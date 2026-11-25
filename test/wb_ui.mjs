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
import { snapFrame, impactFrame, leftFrame, storm, SERVER0, handle as hOf, tickFrame, hitFrame, respawnFrame, megaFrame, phaseFrame, volleyFrame, minionFrame, shotFrame, endFrame, endYouFrame } from './fixtures/wb-frames.mjs';
import { PLAYBACK_HZ, BOSSES, LEVELS, ACHIEVEMENTS, ARENAS } from '../public/wb/wb-const.js';
import { zBase } from '../public/wb/wb-camera.js';
import { hhmmss, mmss } from '../public/wb/wb-clock.js';

if (!hasChrome()) { console.log(`SKIP  wb_ui tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 300000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_ui overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
// Or `--only c19` on the command line, which wins: the fault-injection sweep
// (tools/worldboss/fault-injection.mjs) names its suites by their arguments.
const ONLY_AT = process.argv.indexOf('--only', 2);
const ONLY = ((ONLY_AT > 0 && process.argv[ONLY_AT + 1]) || process.env.WB_UI_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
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

// ---- c20: Bay controls' Arena detail row and the Developer sheet -------------
// WHY C20 EXISTS. Arena detail is a device setting the player must be able to
// see and change in Bay controls (spec 2.17), and the two developer accounts
// reach the test-boss tools through a sheet whose every command is a frame the
// server answers (5.11). Three failures would be invisible until a developer
// tried them: a seventh row that pushes Bay controls off a small phone, a
// Developer button an ordinary player can see, and a spawn move or End that
// goes out without the confirmation 2.15 promises.
if (want('c20')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const HOME_FIT_VIEWS = [
    { name: '667x375', w: 667, h: 375 }, { name: '812x375', w: 812, h: 375 }, { name: '874x402', w: 874, h: 402 },
    { name: '874x402 iPhone 17 safe areas', w: 874, h: 402, css: ':root{--sa-l:62px;--sa-r:62px;--sa-b:21px;--sa-t:0px}' },
    { name: '932x430', w: 932, h: 430 }, { name: '568x320', w: 568, h: 320 }, { name: '1194x834 iPad', w: 1194, h: 834 }, { name: '834x1194 iPad portrait', w: 834, h: 1194 },
  ];
  const click = (sel) => cdp.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); e.click(); return true; })()`);
  const text = (sel) => cdp.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
  const texts = (sel) => cdp.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.replace(/\\s+/g, ' ').trim())`);
  const sent = () => cdp.ev('window.__tx.filter((f) => f.type === "wb")');
  const lastWb = async () => { const a = await sent(); return a[a.length - 1]; };
  const STATE = (dev, extra = {}) => ({ type: 'wb', op: 'state', on: true, next: Date.now() + 2 * 3600e3, live: null, ...(dev ? { dev } : {}), now: Date.now(), ...extra });
  const LIVE = () => ({ lv: 3, boss: 'hydra', arena: 'skyline', mega: false, ends: Date.now() + 462000, players: 23, full: false });
  const reply = (cmd, rest) => inject(cdp, [{ type: 'wb', op: 'dev', cmd, ...rest }]);
  try {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2 });
    await stubSocket(cdp);
    await cdp.ev(`(() => { try { localStorage.removeItem('cc_wb_detail'); localStorage.removeItem('cc_wb_detail_auto'); } catch {} Bay.show('settings'); return true; })()`);

    await t('c20 the Arena detail row', async () => {
      const row = () => cdp.ev(`(() => { const r = document.querySelector('#bay .wbr'); if (!r) return null;
        return { name: r.querySelector('.rn2').textContent, line: r.querySelector('.rd').textContent,
          segs: [...r.querySelectorAll('.wbseg button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]), store: localStorage.getItem('cc_wb_detail') }; })()`);
      let r = await row();
      assert.ok(r, 'no Arena detail row in Bay controls');
      assert.equal(r.name, 'Arena detail');
      assert.deepEqual(r.segs, [['Auto', 'true'], ['High', 'false'], ['Medium', 'false'], ['Low', 'false']]);
      assert.equal(r.line, 'Auto: picked for this phone (now High)');
      await click('#bay .wbseg [data-wbdetail="medium"]');
      r = await row();
      assert.equal(r.store, 'medium');
      assert.deepEqual(r.segs, [['Auto', 'false'], ['High', 'false'], ['Medium', 'true'], ['Low', 'false']]);
      await click('#bay .wbseg [data-wbdetail="auto"]');
      await cdp.ev(`(localStorage.setItem('cc_wb_detail_auto', JSON.stringify({ level: 0, p90: 20, R: 16.7 })), Bay.show('settings'), true)`);
      assert.equal((await row()).line, 'Auto: picked for this phone (now Low)');
      await cdp.ev(`(localStorage.setItem('cc_wb_detail_auto', JSON.stringify({ level: 1 })), Bay.show('settings'), true)`);
      assert.equal((await row()).line, 'Auto: picked for this phone (now Medium)');
      // An unreadable history is High, as the fight's own start is.
      await cdp.ev(`(localStorage.setItem('cc_wb_detail_auto', '{nope'), Bay.show('settings'), true)`);
      assert.equal((await row()).line, 'Auto: picked for this phone (now High)');
      // The names are wb-detail.js's (the row cannot import the module).
      const twin = await cdp.ev(`import('/wb/wb-detail.js').then((m) => [m.LEVELS[0].name, m.LEVELS[1].name, m.LEVELS[2].name])`);
      assert.deepEqual(twin, ['Low', 'Medium', 'High']);
      await cdp.ev(`(localStorage.removeItem('cc_wb_detail_auto'), localStorage.removeItem('cc_wb_detail'), true)`);
    });

    await t('c20 the Developer button only for developers', async () => {
      const rail = () => texts('#wbd .wbd-rail button');
      const shut = () => cdp.ev(`(() => { const e = document.getElementById('wbd'); if (e && !e.hidden) document.querySelector('#wbd [data-wbd-close]').click(); return true; })()`);
      await inject(cdp, [STATE(null)]);
      await cdp.ev(`(Bay.show('settings'), true)`);
      assert.equal(await cdp.ev(`!!document.querySelector('#bay .wbdev')`), false, 'a player sees the Developer button');
      await inject(cdp, [STATE({ role: 'dev', lv: 2, boss: 'scorpion', arena: 'crystal' })]);
      assert.equal(await text('#bay .wbdev'), 'Developer', 'the button did not appear in place when the state came');
      await click('#bay .wbdev');
      assert.equal(await cdp.ev(`!document.getElementById('wbd').hidden`), true);
      assert.deepEqual(await rail(), ['Test boss', 'Test crowd', 'Server status', 'Spawn controls', 'Send test alert']);
      await shut();
      await inject(cdp, [STATE({ role: 'review' })]);
      await click('#bay .wbdev');
      assert.deepEqual(await rail(), ['Test boss', 'Test crowd']);
      // The role going away closes the open sheet and takes the button.
      await inject(cdp, [STATE(null)]);
      assert.equal(await cdp.ev(`document.getElementById('wbd').hidden`), true, 'the sheet stayed open for a non-developer');
      assert.equal(await cdp.ev(`!!document.querySelector('#bay .wbdev')`), false);
      assert.equal(await cdp.ev(`document.getElementById('bay').inert`), false, 'the bay stayed inert');
    });

    await t('c20 developer frames', async () => {
      await inject(cdp, [STATE({ role: 'dev', lv: 2, boss: 'scorpion', arena: 'crystal' }, { live: LIVE() })]);
      await cdp.ev(`(Bay.show('settings'), window.__tx.length = 0, true)`);
      await click('#bay .wbdev');
      // Test boss: level 3 with the Mega form.
      await click('#wbd [data-lv="3"]');
      await click('#wbd [data-mega]');
      assert.equal(await cdp.ev(`document.querySelector('#wbd [data-mega]').getAttribute('aria-checked')`), 'true');
      await click('#wbd [data-start]');
      assert.deepEqual(await lastWb(), { type: 'wb', op: 'dev', cmd: 'testBoss', lv: 3, mega: true });
      await reply('testBoss', { ok: false, error: 'limit' });
      assert.match(await text('#wbd [data-st]'), /Two test arenas are already running/);
      assert.equal(await cdp.ev(`!document.getElementById('wbd').hidden`), true, 'a refused start closed the sheet');
      await reply('testBoss', { ok: true });   // nobody is waiting: dropped
      await click('#wbd [data-start]');
      await reply('testBoss', { ok: true });
      assert.equal(await cdp.ev(`document.getElementById('wbd').hidden`), true, 'a started test boss left the sheet open');
      await click('#bay .wbdev');
      // Test crowd: 14 computer tanks + you = 15 = MEGA.
      await click('#wbd [data-pane="crowd"]');
      const setCrowd = (n) => cdp.ev(`(() => { const r = document.querySelector('#wbd [data-crowd]'); r.value = ${n}; r.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      const sizes = () => cdp.ev(`[...document.querySelectorAll('#wbd [data-sz].on')].map((b) => b.textContent)`);
      assert.equal(await text('#wbd .wbd-sz'), 'S / M / L / MEGA (they fuse)');
      for (const [n, want] of [[0, 'S'], [3, 'S'], [4, 'M'], [8, 'M'], [9, 'L'], [13, 'L'], [14, 'MEGA'], [49, 'MEGA']]) {
        await setCrowd(n);
        assert.deepEqual(await sizes(), [want], `${n} computer tanks`);
      }
      await setCrowd(14);
      await click('#wbd [data-addcrowd]');
      assert.deepEqual(await lastWb(), { type: 'wb', op: 'dev', cmd: 'testCrowd', n: 14 });
      await reply('testCrowd', { ok: true, data: { n: 14, size: 'MEGA' } });
      assert.match(await text('#wbd [data-st]'), /Added 14 computer tanks/);
      // Server status.
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-pane="status"]');
      assert.deepEqual(await sent(), [{ type: 'wb', op: 'dev', cmd: 'status' }]);
      await reply('status', { ok: true, data: { state: 'live', sockets: 214, players: 23, arenas: 1, testArenas: 0, rssMB: 412, heapMB: 190, lagP99Ms: 7, outboundMB: 3, roomCap: 400, roomCapOffset: 0,
        pushesQueued: 0, writesPending: 0, migration: 'ok', next: { at: Date.now() + 7200e3, lv: 2, boss: 'scorpion' }, freeze: { on: false, from: Date.now() + 3600e3 }, label: 'PLAYERS CANNOT SEE THIS' } });
      const rows = await texts('#wbd .wbd-stat');
      assert.ok(rows.some((r) => r.startsWith('Players in World Boss') && r.endsWith('23')), JSON.stringify(rows));
      const nx = rows.find((r) => r.startsWith('Next spawn'));
      assert.ok(nx && nx.includes('PLAYERS CANNOT SEE THIS') && nx.includes('LVL 2 Crystal Scorpion') && nx.includes('Crystal Geode'), String(nx));
      // Spawn controls.
      await click('#wbd [data-pane="spawn"]');
      assert.match(await text('#wbd .wbd-pane'), /Live now: NEON HYDRA, LVL 3, 23 players, 7:\d\d left\./);
      await click('#wbd [data-mv="-10"]');
      const tm = await text('#wbd [data-tm]');
      assert.match(tm, /^\d\d:\d\d$/);
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-ask="move"]');
      assert.equal(await text('#wbd [data-cf="move"] p'), `Move the next World Boss to ${tm} Brisbane time?`);
      assert.deepEqual(await sent(), [], 'a moveSpawn frame went out before the confirmation');
      assert.deepEqual(await texts('#wbd [data-cf="move"] button'), ['Cancel', 'Move']);
      await click('#wbd [data-no]');
      assert.deepEqual(await sent(), [], 'Cancel sent a frame');
      assert.equal(await cdp.ev(`!!document.querySelector('#wbd [data-cf]')`), false);
      await click('#wbd [data-ask="move"]');
      await click('#wbd [data-yes="move"]');
      const mv = await lastWb();
      assert.equal(mv.cmd, 'moveSpawn');
      assert.deepEqual(Object.keys(mv).sort(), ['at', 'cmd', 'op', 'type']);
      const hm = await cdp.ev(`(() => { const d = new Date(${mv.at} + 10 * 3600000); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); })()`);
      assert.equal(hm, tm, 'the frame moved to a different time than the one confirmed');
      await reply('moveSpawn', { ok: false, error: 'alert_sent' });
      assert.equal(await text('#wbd .wbd-pane [data-st]'), 'The alert for this spawn has gone out, so it can no longer be moved.');
      await click('#wbd [data-ask="move"]');
      await click('#wbd [data-yes="move"]');
      await reply('moveSpawn', { ok: true, data: { at: mv.at }, warn: 'gap' });
      assert.match(await text('#wbd [data-st]'), /Under 8 hours after the previous World Boss\.$/);
      // The picker stays in its range: [now + 6 min, 23:59 of the spawn's Brisbane day].
      const expMin = () => cdp.ev(`(() => { const nx = window.CC_WB.next, off = window.CC_WB.offset || 0, D = 86400000, B = 36000000;
        const day = Math.floor((nx + B) / D) * D - B;
        const m = Math.max(Math.ceil((Date.now() + off + 360000) / 60000) * 60000, day);
        const d = new Date(m + B); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); })()`);
      const e0 = await expMin();
      for (let i = 0; i < 30; i++) await click('#wbd [data-mv="-60"]');
      const e1 = await expMin();
      const lo = await text('#wbd [data-tm]');
      assert.ok(lo === e0 || lo === e1, `lower bound: label ${lo}, expected ${e0} or ${e1}`);
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-ask="move"]');
      await click('#wbd [data-yes="move"]');
      const mlo = await lastWb();
      assert.equal(mlo.cmd, 'moveSpawn');
      const loHm = await cdp.ev(`(() => { const d = new Date(${mlo.at} + 10 * 3600000); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); })()`);
      assert.equal(loHm, lo, 'the sent time is not the clamped minimum');
      assert.ok(mlo.at >= Date.now() + 5 * 60000, 'sent a time earlier than the alert allows');
      await reply('moveSpawn', { ok: true, data: { at: mlo.at } });
      for (let i = 0; i < 30; i++) await click('#wbd [data-mv="60"]');
      assert.equal(await text('#wbd [data-tm]'), '23:59');
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-ask="move"]');
      await click('#wbd [data-yes="move"]');
      const mhi = await lastWb();
      const hiHm = await cdp.ev(`(() => { const d = new Date(${mhi.at} + 10 * 3600000); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); })()`);
      assert.equal(hiHm, '23:59', 'the sent time is past the last minute of the day');
      await reply('moveSpawn', { ok: true, data: { at: mhi.at } });
      // End the live boss.
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-ask="end"]');
      assert.equal(await text('#wbd [data-cf="end"] p'), 'End the live NEON HYDRA now? 23 players are fighting. It ends as ESCAPED and nobody gets rewards.');
      assert.deepEqual(await sent(), [], 'endLive went out before the confirmation');
      await click('#wbd [data-yes="end"]');
      assert.deepEqual(await lastWb(), { type: 'wb', op: 'dev', cmd: 'endLive' });
      await reply('endLive', { ok: true, data: { arenas: 1, players: 23 } });
      assert.match(await text('#wbd [data-st]'), /ended as ESCAPED/);
      // Test alert: the reply's text is shown as sent, as text.
      await cdp.ev('window.__tx.length = 0');
      await click('#wbd [data-pane="alert"]');
      await click('#wbd [data-send="5min"]');
      assert.deepEqual(await lastWb(), { type: 'wb', op: 'dev', cmd: 'testAlert', kind: '5min' });
      await reply('testAlert', { ok: true, data: { kind: '5min', text: 'World Boss in 5 minutes - <i>Tap</i> to get ready.' } });
      assert.equal(await text('#wbd [data-st]'), 'Sent: World Boss in 5 minutes - <i>Tap</i> to get ready.');
      assert.equal(await cdp.ev(`!!document.querySelector('#wbd [data-st] i')`), false, 'a reply text became markup');
      await click('#wbd [data-send="mega"]');
      assert.deepEqual(await lastWb(), { type: 'wb', op: 'dev', cmd: 'testAlert', kind: 'mega' });
      // A socket that is down says so at once, and sends nothing.
      await cdp.ev('(window.__tx.length = 0, S.ws.readyState = 3, true)');
      await click('#wbd [data-send="5min"]');
      assert.match(await text('#wbd [data-st]'), /not reachable/);
      assert.deepEqual(await sent(), []);
      await cdp.ev('(S.ws.readyState = 1, true)');
      // Escape puts the sheet away and gives the focus back to the button.
      await cdp.ev(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
      assert.equal(await cdp.ev(`document.getElementById('wbd').hidden`), true);
      assert.equal(await cdp.ev(`document.activeElement && document.activeElement.classList.contains('wbdev')`), true, 'the focus did not return to the Developer button');
    });

    await t('c20 Bay controls still fits', async () => {
      const worst = [];
      for (const v of HOME_FIT_VIEWS) {
        await openGame(cdp, srv.port, { w: v.w, h: v.h, dpr: 2 });
        if (v.css) await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(v.css)}; document.head.appendChild(s); return true; })()`);
        await stubSocket(cdp);
        await inject(cdp, [STATE({ role: 'dev', lv: 2, boss: 'scorpion', arena: 'crystal' })]);
        await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}'; document.head.appendChild(s); Bay.show('settings'); return true; })()`);
        await sleep(200);
        const g = await cdp.ev(`(() => {
          const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:' + css; document.body.appendChild(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
          const u = len('calc(var(--u) * 1000)') / 1000;
          const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
          const stage = box(document.querySelector('#bay .stage'));
          const rows = [...document.querySelectorAll('#bay .set .row')].map(box);
          const cols = [...document.querySelectorAll('#bay .set > div')].map((c) => [...c.children].map((e) => box(e)));
          const fs = (sel) => [...document.querySelectorAll(sel)].map((e) => parseFloat(getComputedStyle(e).fontSize) / u);
          const head = { dev: box(document.querySelector('#bay .wbdev')), pm: box(document.querySelector('#bay .pm')), bk: box(document.querySelector('#bay .bk')), title: box(document.querySelector('#bay .phead > span')) };
          const seg = [...document.querySelectorAll('#bay .wbseg button')].map(box);
          return { u, stage, rows, cols, head, seg, rd: fs('#bay .set .row .rd'), rn: fs('#bay .set .row .rn2'), sg: fs('#bay .wbseg button'), dv: fs('#bay .wbdev'),
            cut: [...document.querySelectorAll('#bay .set .row .rd')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent),
            iw: innerWidth, ih: innerHeight };
        })()`);
        const V = v.name, e = 0.6;
        // 13: with the World Boss on, World Boss alerts joins the toggles
        // (task C19), and Arena detail and Privacy policy sit at the foot of
        // the right column, which ends at 424u, as the left column's seventh
        // row did before (block c19 holds every row with alerts on).
        assert.equal(g.rows.length, 13, V + ': the row count changed (' + g.rows.length + ')');
        // Inside the 932 x 430u frame, which is the page (the body's top is
        // 60u on this screen).
        for (const r of g.rows) assert.ok(r.t >= g.stage.t - e && r.b <= g.stage.b + e && r.l >= g.stage.l - e && r.r <= g.stage.r + e, V + ': a row is outside the page ' + JSON.stringify([r, g.stage]));
        assert.ok(Math.max(...g.cols[0].map((c) => c.b)) <= g.stage.t + 428 * g.u, V + ': the left column ends past 428u');
        for (const col of g.cols) col.forEach((c, i) => { if (i) assert.ok(c.t >= col[i - 1].b - e, V + ': rows overlap'); });
        assert.ok(g.cols[0].every((c) => c.r <= g.cols[1][0].l + e), V + ': the columns overlap');
        const meet = (a, b) => a.l < b.r - e && b.l < a.r - e && a.t < b.b - e && b.t < a.b - e;
        assert.ok(!meet(g.head.dev, g.head.pm) && !meet(g.head.dev, g.head.bk) && !meet(g.head.dev, g.head.title), V + ': the Developer button overlaps the header ' + JSON.stringify(g.head));
        assert.ok(g.head.dev.t >= g.stage.t - e && g.head.dev.r <= g.stage.r + e, V + ': the Developer button is outside the page');
        g.seg.forEach((s, i) => { if (i) assert.ok(s.l >= g.seg[i - 1].r - e, V + ': segments overlap'); });
        assert.equal(g.seg.length, 4);
        assert.ok(g.rd.every((s) => s >= 12.99) && g.sg.every((s) => s >= 12.99) && g.dv.every((s) => s >= 13.99) && g.rn.every((s) => s >= 14.99), V + ': text under 13u ' + JSON.stringify([g.rd, g.sg, g.rn]));
        assert.deepEqual(g.cut, [], V + ': a line is cut short');
        worst.push(V + ' ' + Math.round(Math.max(...g.rows.map((r) => r.b)) - g.stage.t) + '/' + Math.round(g.stage.b - g.stage.t));
      }
      console.log('    bottoms: ' + worst.join('; '));
    });
    await t('c20 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c21: the Service record's World Boss block, the carry key --------------
// WHY C21 EXISTS. The Service record is where a player sees what the World Boss
// has made of them: six numbers, the ARENA BADGE (the highest level beaten, in
// that level's colour, turning over in 3D when a higher one arrives) and 13
// achievements. And a guest account that signs out to sign in to another keeps
// its World Boss history only if the one-time carry key goes across. Failures
// that would be invisible until a player met them: a block that pushes the
// Challenges list off a small phone, a badge that flat-squashes (or turns for a
// player who asked for calm), a Service record that asks the server on every
// repaint, a carry key sent by a guest's own hello, kept past ten minutes or
// sent twice.
if (want('c21')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const VIEWS = [
    { name: '667x375', w: 667, h: 375 }, { name: '812x375', w: 812, h: 375 }, { name: '874x402', w: 874, h: 402 },
    { name: '874x402 iPhone 17 safe areas', w: 874, h: 402, css: ':root{--sa-l:62px;--sa-r:62px;--sa-b:21px;--sa-t:0px}' },
    { name: '932x430', w: 932, h: 430 }, { name: '568x320', w: 568, h: 320 }, { name: '1194x834 iPad', w: 1194, h: 834 }, { name: '834x1194 iPad portrait', w: 834, h: 1194 },
  ];
  const REC = { joined: 31, kills: 12, kills_l1: 4, kills_l2: 3, kills_l3: 3, kills_l4: 2, kills_l5: 0, mega_kills: 1, final_blows: 2, best_damage: 4812, weak_hits: 143,
    volleys: 9, minions: 77, streak: 5, best_streak: 9, last_day: '2026-10-30', best_level: 3,
    achievements: { wb_first: '2026-10-01T00:00:00Z', wb_l3: '2026-10-05T00:00:00Z', wb_sharp: '2026-10-06T00:00:00Z', wb_streak: '2026-10-09T00:00:00Z' } };
  const text = (sel) => cdp.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
  const texts = (sel) => cdp.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.replace(/\\s+/g, ' ').trim())`);
  const wbTx = () => cdp.ev('window.__tx.filter((f) => f.type === "wb")');
  const setRec = (rec) => cdp.ev(`(${rec ? `localStorage.setItem('cc_wb_record', ${JSON.stringify(JSON.stringify(rec))})` : `localStorage.removeItem('cc_wb_record')`}, true)`);
  const reply = (rec) => inject(cdp, [{ type: 'wb', op: 'record', rec }]);
  const fresh = async (opts = {}) => {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, ...opts });
    await stubSocket(cdp);
    await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}'; document.head.appendChild(s); return true; })()`);
  };
  // The badge's own samples over `ms`: [turn mode, yaw, the words] every frame.
  const watch = (ms) => cdp.ev(`new Promise((done) => { const out = []; const t0 = performance.now();
    const f = () => { const b = document.querySelector('#bay .wbm'); if (b && b.dataset.yaw) out.push([b.dataset.turn || '', Number(b.dataset.yaw), b.querySelector('.c1').textContent]);
      if (performance.now() - t0 < ${ms}) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); })`, ms + 5000);
  try {
    await fresh();
    await setRec(null);

    await t('c21 the World Boss block', async () => {
      await setRec(REC);
      await cdp.ev(`(Bay.show('career'), true)`);
      assert.deepEqual(await texts('#bay .wbr-k span'), ['World Bosses joined', 'Kills', 'Best damage', 'Weak-spot hits', 'Daily streak', 'Best streak']);
      assert.deepEqual(await texts('#bay .wbr-k b'), ['31', '12', '4,812', '143', '5 days', '9 days']);
      assert.equal(await text('#bay .wbm .c1'), 'LVL 3');
      assert.equal(await text('#bay .wbm .c2'), 'BRUTAL');
      assert.equal(await cdp.ev(`getComputedStyle(document.querySelector('#bay .wbm .c1')).color`), 'rgb(255, 138, 46)');
      assert.equal(await cdp.ev(`getComputedStyle(document.querySelector('#bay .wbm .c2')).color`), 'rgb(255, 138, 46)');
      assert.equal(await text('#bay .wbr-n'), '4 of 13');
      assert.match(await text('#bay .wbr-h'), /^World Boss\s*Arena badge: the highest level you have beaten$/);
      const GREY = 'rgb(122, 137, 176)';
      const icons = await cdp.ev(`[...document.querySelectorAll('#bay .wbr-ic')].map((e) => { const parts = [...e.querySelectorAll('svg > *, svg g > *')].filter((x) => x.tagName !== 'g').map((x) => { const c = getComputedStyle(x); return [c.fill, c.stroke]; });
        return { id: e.dataset.ach, got: e.classList.contains('got'), parts, vb: e.querySelector('svg').getAttribute('viewBox').split(' ').slice(2).join(' '), title: e.title }; })`);
      assert.equal(icons.length, 13);
      assert.ok(icons.every((i) => i.vb === '24 24'), 'an icon is not on a 24 x 24 view box');
      for (const i of icons) {
        assert.ok(i.parts.length > 0, i.id + ' has no drawing');
        if (['wb_first', 'wb_l3', 'wb_sharp', 'wb_streak'].includes(i.id)) {
          assert.ok(i.got, i.id + ' not earned');
          assert.ok(i.parts.some(([f, s]) => (f !== 'none' && f !== GREY) || (s !== 'none' && s !== GREY)), i.id + ' earned but not in colour');
          assert.ok(!i.parts.every(([f, s]) => f === 'none' && s === GREY), i.id + ' earned but outlined');
        } else {
          assert.ok(!i.got, i.id + ' earned');
          assert.ok(i.parts.every(([f, s]) => f === 'none' && s === GREY), i.id + ' not outlined: ' + JSON.stringify(i.parts));
        }
      }
      // Names, lines and ids are wb-const.js's (the block cannot import it).
      const twin = await cdp.ev(`import('/wb/wb-const.js').then((m) => ({ ach: m.ACHIEVEMENTS.map((a) => [a[0], a[1] + ' - ' + a[2]]), lv: m.LEVELS.slice(1).map((l) => [l.word, l.color]) }))`);
      assert.deepEqual(icons.map((i) => [i.id, i.title]), twin.ach);
      // Every level's words and colour, and the empty frame.
      for (let n = 0; n <= 5; n++) {
        await setRec({ ...REC, best_level: n });
        await cdp.ev(`(Bay.show('home'), Bay.show('career'), true)`);
        await sleep(100);   // a raised level turns over first; wait for it to land
        assert.ok(await cdp.until(`!document.querySelector('#bay .wbm').dataset.turn`, 4000), 'a turn never ended');
        if (n) {
          assert.equal(await text('#bay .wbm .c1'), 'LVL ' + n); assert.equal(await text('#bay .wbm .c2'), twin.lv[n - 1][0]);
          const want = twin.lv[n - 1][1], rgb = [1, 3, 5].map((k) => parseInt(want.slice(k, k + 2), 16)).join(', ');
          assert.equal(await cdp.ev(`getComputedStyle(document.querySelector('#bay .wbm .c2')).color`), 'rgb(' + rgb + ')');
        } else { assert.equal(await text('#bay .wbm .c1'), 'No badge'); assert.equal(await text('#bay .wbm .c2'), 'yet'); }
      }
      // The badge is really drawn: the canvas has pixels.
      assert.ok((await pixelHash(cdp, `document.querySelector('#bay .wbm canvas')`)).lit > 500, 'the badge canvas is empty');
    });

    await t('c21 offline shows the last copy', async () => {
      await fresh();   // a page that has not shown a badge yet (the shown level is per page)
      await setRec({ ...REC, kills: 7, best_level: 2 });
      await cdp.ev(`(S.ws = null, S.connected = false, window.__tx = [], Bay.show('home'), Bay.show('career'), true)`);
      assert.deepEqual(await texts('#bay .wbr-k b'), ['31', '7', '4,812', '143', '5 days', '9 days']);
      assert.equal(await text('#bay .wbm .c1'), 'LVL 2');
      assert.equal(await cdp.ev(`window.__tx.length`), 0);
      // Nothing cached and no socket: dashes and the empty frame, never zeros.
      await setRec(null);
      await cdp.ev(`(Bay.show('home'), Bay.show('career'), true)`);
      assert.deepEqual(await texts('#bay .wbr-k b'), ['—', '—', '—', '—', '—', '—']);
      assert.equal(await text('#bay .wbm .c1'), 'No badge');
      assert.equal(await text('#bay .wbr-n'), '0 of 13');
      // And wbRecord() itself answers null at once, with a frame in neither direction.
      assert.equal(await cdp.ev(`wbRecord().then((r) => r)`), null);
    });

    await t('c21 opening the Service record asks once', async () => {
      await stubSocket(cdp);
      await setRec(null);
      await reply(null);   // frees any ask a block before this one left waiting
      await cdp.ev(`(Bay.show('home'), window.__tx.length = 0, Bay.show('career'), true)`);
      assert.deepEqual(await wbTx(), [{ type: 'wb', op: 'record' }]);
      // The answer repaints in place, caches, and does not ask again; neither does a repaint.
      await reply(REC);
      await cdp.ev(`(Bay.show('career'), true)`);
      assert.equal((await wbTx()).length, 1, 'a repaint asked again');
      assert.deepEqual(await texts('#bay .wbr-k b'), ['31', '12', '4,812', '143', '5 days', '9 days']);
      assert.equal(await cdp.ev(`JSON.parse(localStorage.getItem('cc_wb_record')).best_damage`), 4812);
      // Two askers in a breath share one frame and one answer.
      await cdp.ev(`(window.__tx.length = 0, window.__both = [wbRecord(5000), wbRecord(5000)], true)`);
      assert.equal((await wbTx()).length, 1);
      await reply({ ...REC, kills: 13 });
      assert.deepEqual(await cdp.ev(`Promise.all(window.__both).then((r) => r.map((x) => x && x.kills))`), [13, 13]);
      // No answer in time: null, and the last copy is untouched.
      assert.equal(await cdp.ev(`wbRecord(150)`, 5000), null);
      assert.equal(await cdp.ev(`JSON.parse(localStorage.getItem('cc_wb_record')).kills`), 13);
      // An empty answer (the server could not read it) does not wipe the copy.
      await reply(null);
      assert.equal(await cdp.ev(`JSON.parse(localStorage.getItem('cc_wb_record')).kills`), 13);
    });

    await t('c21 the badge turns in 3D when it rises', async () => {
      await fresh();
      await setRec({ ...REC, best_level: 2 });
      await cdp.ev(`(Bay.show('home'), Bay.show('career'), true)`);
      await sleep(300);
      assert.equal(await text('#bay .wbm .c1'), 'LVL 2');
      // At rest it sways a little and never turns over.
      const rest = await watch(500);
      assert.ok(rest.every((r) => r[0] === '' && Math.abs(r[1] + 0.32) <= 0.26), 'the resting badge turned or swung too far');
      assert.ok(rest.every((r) => r[2] === 'LVL 2'));
      await cdp.ev(`(window.__w = (${'(ms) => new Promise((done) => { const out = []; const t0 = performance.now(); const f = () => { const b = document.querySelector("#bay .wbm"); if (b && b.dataset.yaw) out.push([b.dataset.turn || "", Number(b.dataset.yaw), b.querySelector(".c1").textContent]); if (performance.now() - t0 < ms) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); })'})(1900), true)`);
      await reply({ ...REC, best_level: 3 });
      const run = await cdp.ev(`window.__w`, 8000);
      const turning = run.filter((r) => r[0] === 'rotateY');
      assert.ok(turning.length > 20, 'no rotateY turn (' + turning.length + ' frames)');
      const yaws = turning.map((r) => r[1]);
      assert.ok(Math.max(...yaws) - Math.min(...yaws) >= 5.5, 'the badge did not turn over (a full turn is 2 pi): ' + (Math.max(...yaws) - Math.min(...yaws)).toFixed(2));
      // It turns through the edge-on view in small steps, never a jump.
      for (let i = 1; i < yaws.length; i++) assert.ok(Math.abs(yaws[i] - yaws[i - 1]) < 0.6, 'a yaw jump of ' + (yaws[i] - yaws[i - 1]).toFixed(2));
      // The old words stay until the old face has turned away (half a turn), then the new ones.
      const flip = turning.findIndex((r) => r[2] === 'LVL 3');
      assert.ok(flip > 0 && turning.slice(0, flip).every((r) => r[2] === 'LVL 2'), 'the words did not change once, mid-turn');
      assert.ok(yaws[flip] - yaws[0] >= 3.0, 'the words changed before the old face turned away: ' + (yaws[flip] - yaws[0]).toFixed(2));
      assert.equal(run[run.length - 1][2], 'LVL 3');
      assert.equal(run[run.length - 1][0], '', 'the turn never ended');
      assert.equal(await text('#bay .wbm .c2'), 'BRUTAL');
      // No turn for the same level, or a lower one.
      const calm = await cdp.ev(`window.__w = null, true`);
      await reply({ ...REC, best_level: 3 });
      const again = await watch(400);
      assert.ok(again.every((r) => r[0] === ''));
      await reply({ ...REC, best_level: 1 });
      await sleep(150);
      assert.equal(await text('#bay .wbm .c1'), 'LVL 1');
    });

    await t('c21 the badge fades under reduced motion', async () => {
      await fresh({ reduced: true });
      await setRec({ ...REC, best_level: 2 });
      await cdp.ev(`(Bay.show('home'), Bay.show('career'), true)`);
      await sleep(300);
      await cdp.ev(`(window.__w = (${'(ms) => new Promise((done) => { const out = []; const t0 = performance.now(); const f = () => { const b = document.querySelector("#bay .wbm"); if (b && b.dataset.yaw) out.push([b.dataset.turn || "", Number(b.dataset.yaw), b.querySelector(".c1").textContent]); if (performance.now() - t0 < ms) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); })'})(1200), true)`);
      await reply({ ...REC, best_level: 3 });
      const run = await cdp.ev(`window.__w`, 8000);
      assert.ok(run.some((r) => r[0] === 'fade'), 'no fade');
      assert.ok(run.every((r) => r[0] !== 'rotateY'), 'the badge turned for a player who asked for calm');
      assert.ok(run.every((r) => r[1] === -0.36), 'the badge swayed or turned: ' + JSON.stringify([...new Set(run.map((r) => r[1]))]));
      assert.equal(run[run.length - 1][2], 'LVL 3');
      assert.equal(run[run.length - 1][0], '');
    });

    await t('c21 the carry key goes across a sign-out', async () => {
      await fresh();
      // A page whose Cloud is stubbed: the sign-out and the hello are under test, not the network.
      const JWT = (claims) => 'e30.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
      await cdp.ev(`(() => { window.__order = [];
        window.Cloud.signOut = async () => { window.__order.push('signOut'); window.__tx.push({ type: 'SIGNOUT' }); };
        window.Cloud.enabled = () => true;
        window.confirm = () => true;
        localStorage.removeItem('cc_wb_carry'); return true; })()`);
      const tx = () => cdp.ev('window.__tx.map((f) => f.type === "wb" ? "wb:" + f.op : f.type)');
      // A LINKED account's sign-out sends no carry.
      await cdp.ev(`(window.CC_ACCOUNT = { anonymous: false }, window.__tx.length = 0, document.getElementById('accSignOutBtn').click(), true)`);
      await cdp.until(`window.__order.length === 1`, 5000);
      assert.ok(!(await tx()).includes('wb:carry'), 'a linked account asked for a carry key');
      // A GUEST's does, before Cloud.signOut, and the key waits at most 1.5 s.
      await cdp.ev(`(window.CC_ACCOUNT = { anonymous: true }, window.__order.length = 0, window.__tx.length = 0, document.getElementById('accSignOutBtn').click(), true)`);
      assert.ok(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'carry')`, 3000), 'no carry frame');
      assert.equal(await cdp.ev(`window.__order.length`), 0, 'signed out before the key came');
      const before = await cdp.ev(`Date.now()`);
      await inject(cdp, [{ type: 'wb', op: 'carry', key: 'k1' }]);
      assert.ok(await cdp.until(`window.__order.length === 1`, 3000), 'never signed out');
      const order = await tx();
      assert.ok(order.indexOf('wb:carry') >= 0 && order.indexOf('wb:carry') < order.indexOf('SIGNOUT'), 'carry not before the sign-out: ' + order.join(','));
      const c = await cdp.ev(`JSON.parse(localStorage.getItem('cc_wb_carry'))`);
      assert.equal(c.key, 'k1');
      assert.ok(c.until >= before + 599000 && c.until <= before + 611000, 'until is not now + 10 minutes: ' + (c.until - before));
      // No key in 1.5 s: the sign-out goes ahead, nothing is stored.
      await cdp.ev(`(localStorage.removeItem('cc_wb_carry'), window.CC_ACCOUNT = { anonymous: true }, window.__order.length = 0, window.__tx.length = 0, document.getElementById('accSignOutBtn').click(), true)`);
      const t0 = Date.now();
      assert.ok(await cdp.until(`window.__order.length === 1`, 4000), 'the sign-out waited past its limit');
      const waited = Date.now() - t0;
      assert.ok(waited >= 1300 && waited < 2600, 'waited ' + waited + ' ms');
      assert.equal(await cdp.ev(`localStorage.getItem('cc_wb_carry')`), null);

      // THE HELLOS, through the real sendHello. After a reload the key is still there.
      await fresh();
      await cdp.ev(`(() => { window.Cloud.enabled = () => true; window.__tok = null; window.Cloud.token = async () => window.__tok; return true; })()`);
      const hello = async (claims) => {
        await cdp.ev(`(window.__tok = ${JSON.stringify(JWT(claims))}, window.__tx.length = 0, sendHello(S.ws))`, 8000);
        return cdp.ev(`window.__tx.filter((f) => f.type === 'hello' && f.token)`);
      };
      const put = (key, until) => cdp.ev(`(localStorage.setItem('cc_wb_carry', ${JSON.stringify(JSON.stringify({ key, until }))}), true)`);
      const left = () => cdp.ev(`localStorage.getItem('cc_wb_carry')`);
      await put('k1', Date.now() + 599000);
      // A guest's hello never carries it.
      let h = await hello({ is_anonymous: true });
      assert.equal(h.length, 1); assert.ok(!('wbCarry' in h[0]), 'a guest hello carried the key');
      // A linked account's carries it once, then the key is gone.
      h = await hello({ is_anonymous: false });
      assert.equal(h.length, 1); assert.equal(h[0].wbCarry, 'k1');
      assert.equal(await left(), null, 'the key stayed after it was sent');
      h = await hello({ is_anonymous: false });
      assert.ok(!('wbCarry' in h[0]), 'a second hello carried a key');
      // An expired key is removed unsent.
      await put('k2', Date.now() - 1000);
      h = await hello({ is_anonymous: false });
      assert.ok(!('wbCarry' in h[0]), 'an expired key was sent');
      assert.equal(await left(), null, 'an expired key was kept');
      // A key longer than the hello allows is never sent.
      await put('x'.repeat(65), Date.now() + 599000);
      h = await hello({ is_anonymous: false });
      assert.ok(!('wbCarry' in h[0]));
    });

    await t('c21 the block fits', async () => {
      const worst = [];
      for (const v of VIEWS) {
        await openGame(cdp, srv.port, { w: v.w, h: v.h, dpr: 2 });
        if (v.css) await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(v.css)}; document.head.appendChild(s); return true; })()`);
        await stubSocket(cdp);
        await setRec(REC);
        await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}'; document.head.appendChild(s); Bay.show('career'); return true; })()`);
        await sleep(200);
        const g = await cdp.ev(`(() => {
          const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:' + css; document.body.appendChild(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
          const u = len('calc(var(--u) * 1000)') / 1000;
          const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
          const q = (s) => document.querySelector(s);
          const card = q('#bay .wbr-card'), col = q('#bay .achc');
          const words = [];
          for (const e of card.querySelectorAll('.c1,.c2,.wbr-k span,.wbr-k b,.wbr-k small,.wbr-n,.wbr-c')) words.push([e.textContent.trim().slice(0, 24), parseFloat(getComputedStyle(e).fontSize) / u]);
          const spill = [];
          for (const e of card.querySelectorAll('*')) { if (![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
            const rg = document.createRange(); rg.selectNodeContents(e); const w = rg.getBoundingClientRect(), cb = card.getBoundingClientRect();
            if (w.right > cb.right - 1 || w.left < cb.left + 1 || w.bottom > cb.bottom - 1 || w.top < cb.top + 1) spill.push(e.textContent.trim().slice(0, 24)); }
          const head = q('#bay .wbr-h');
          return { u, card: box(card), col: box(col), cv: box(q('#bay .wbm canvas')), achs: box(q('#bay .achs')), head: box(head), stage: box(q('#bay .stage')), words, spill,
            icons: [...document.querySelectorAll('#bay .wbr-i > *')].map((e) => ({ ...box(e), pos: getComputedStyle(e).position })), row: box(q('#bay .wbr-i')), headCut: head.scrollWidth > head.clientWidth + 0.5, cut: [...document.querySelectorAll('#bay .wbr-k b,#bay .wbr-c,#bay .wbr-n')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent) };
        })()`);
        const V = v.name, e = 0.6;
        assert.ok(g.card.l >= g.col.l - e && g.card.r <= g.col.r + e, V + ': the card is wider than its column ' + JSON.stringify([g.card, g.col]));
        assert.ok(g.card.t >= g.stage.t - e && g.card.b <= g.stage.b + e, V + ': the card is off the page');
        assert.ok(g.cv.l >= g.card.l - e && g.cv.r <= g.card.r + e && g.cv.t >= g.card.t - e && g.cv.b <= g.card.b + e, V + ': the badge spills out of the card');
        assert.ok(g.icons.every((i) => i.r <= g.card.r + e && i.l >= g.card.l - e), V + ': an icon runs out of the card');
        // Each achievement icon sits in its own row, in order (final review C-1:
        // the alerts sheet's page-wide .wba rule once made every icon
        // position:fixed, all 13 stacked at the card's corner, and the card
        // check above stayed green). The icons are picked by place, not by
        // class, so this holds whatever class they carry.
        assert.equal(g.icons.length, 13, V + ': the row holds ' + g.icons.length + ' icons');
        assert.deepEqual(g.icons.map((i) => i.pos).filter((p) => p !== 'static'), [], V + ': an icon is taken out of its row');
        assert.ok(g.icons.every((i) => i.l >= g.row.l - e && i.r <= g.row.r + e && i.t >= g.row.t - e && i.b <= g.row.b + e), V + ': an icon lies outside its row ' + JSON.stringify({ row: g.row, icons: g.icons }));
        assert.ok(g.icons.every((i, k) => k === 0 || i.l > g.icons[k - 1].l), V + ': the icons do not run left to right ' + JSON.stringify(g.icons.map((i) => i.l)));
        assert.deepEqual(g.spill, [], V + ': text spills out of the card');
        assert.deepEqual(g.cut, [], V + ': a line is cut short');
        assert.equal(g.headCut, false, V + ': the heading line is cut short');
        assert.ok(g.words.every((w) => w[1] >= 12.99), V + ': text under 13u ' + JSON.stringify(g.words.filter((w) => w[1] < 12.99)));
        assert.ok(g.achs.b <= g.col.b + e && g.achs.h >= 60 * g.u, V + ': the Challenges list has ' + Math.round(g.achs.h / g.u) + 'u left');
        worst.push(V + ' achs ' + Math.round(g.achs.h / g.u) + 'u');
      }
      console.log('    ' + worst.join('; '));
    });
    await t('c21 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c13: the controller, the frame seam and fight input ---------------------
// WHY C13 EXISTS. The fight runs inside app.js's page through one seam
// (WB.frame), one loader (loadWB) and the player's input routed to the
// controller (public/wb/wb.js). Four failures would only show on a real
// phone, and each has its case here (the plan's Review Focus 1-4): a snap that
// arrives while the modules are still loading (it must wait and be replayed,
// never dropped); the app put in the background mid-fight (on return the
// fight jumps to server time with at most one flash, and the hidden-tab
// interval never steps the held match); the socket dropping in a fight
// joined from a held match (the reconnect must resume the fight, not drag the
// player back into the match); and the view changing size mid-fight (the
// scale, the framing and the HUD's keep-out must follow on the next frame).
// The rest pin the input's rates the server enforces (a frame over them is
// dropped, so a release could be lost), the notices' words, and the art's
// memory at DPR 3.
if (want('c13')) {
  const srv = await startServer();
  const cdp = await openChrome();
  // The socket as a recorder that stamps each frame with the page's clock.
  const RECORD = `(() => { window.__tx = []; S.ws = { readyState: 1, send(s) { const m = JSON.parse(s); m.__t = performance.now(); window.__tx.push(m); } }; S.connected = true; return true; })()`;
  const strip = (m) => { const { __t, ...rest } = m; void __t; return rest; };
  const AMMO = { mortar: 2, cluster: 2, napalm: 2 };
  const snapOf = (o) => snapFrame({ ammo: AMMO, ...o });
  // Opens a fight whose art is already in the page, and waits for its first frame.
  const openFight = async (o) => {
    await cdp.ev(`(handle(${JSON.stringify(snapOf(o))}), true)`);
    if (!(await cdp.until('wbActive() && WB.peek().drawnAt !== null', 15000))) throw new Error('the fight never drew a frame');
  };
  const TEXT = {
    idle: 'You were moved out of the fight for being idle. Join again any time while it lasts.',
    restart: 'The World Boss fight will resume in about a minute.',
    address: 'Too many players on this connection are already in this World Boss.',
    full: 'All World Boss arenas are full. Try again in a minute.',
  };
  try {
    // The fight HUD's first-time card (task C14) would cover these fights: seen already.
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: `try { localStorage.setItem('cc_wb_seen', '1'); } catch {}` });
    await stubSocket(cdp);
    await cdp.ev(RECORD);

    await t('c13 frames queued while loading', async () => {
      // The modules and the art come over a link with 800 ms of latency, so
      // the snap and three impacts land long before the import resolves.
      // (The brief's CDP Fetch hold on /wb/wb.js needs Fetch.requestPaused
      // answered, and this harness has no CDP event hook; the latency holds
      // every module request instead, which keeps the import from resolving
      // for several seconds, as on a slow phone.)
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 800, downloadThroughput: -1, uploadThroughput: -1 });
      try {
        const hits = [8400, 8300, 8200].map((hp, i) => impactFrame({ id: 900 + i, hp, max: 10000, burst: [24900, 3000, 300] }));
        // lane 6 (x 17,700): 5,220 units of the band to its right, for the 2 s drive below
        const q = await cdp.ev(`(() => { for (const f of ${JSON.stringify([snapOf({ ev: 1, youLane: 6 }), ...hits])}) handle(f); return { loaded: WB !== null, queued: wbQueue.map((m) => m.op) }; })()`);
        assert.equal(q.loaded, false, 'the controller was loaded already, so nothing waited');
        assert.deepEqual(q.queued, ['snap', 'impact', 'impact', 'impact']);
        if (!(await cdp.until('wbActive()', 40000, 200))) throw new Error('the fight never opened');
        const r = await cdp.ev(`({ hp: WB.peek().f.boss.hp, max: WB.peek().f.boss.max, queued: wbQueue.length })`);
        assert.deepEqual(r, { hp: 8200, max: 10000, queued: 0 });
      } finally {
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
        await cdp.send('Network.disable');
      }
      if (!(await cdp.until('WB.peek().drawnAt !== null', 15000))) throw new Error('the fight never drew a frame');
    });

    await t('c13 a snap opens the fight', async () => {
      const r = await cdp.ev(`({ game: $('game').classList.contains('active'), wbf: $('game').classList.contains('wbf'),
        chips: [...document.querySelectorAll('#weaponStrip .wchip')].map((c) => c.dataset.wid),
        fire: { disabled: $('fireBtn').disabled, label: document.querySelector('#fireBtn .fb-label').textContent },
        clock: !!document.querySelector('#stage > #wbHud .wbclk'), dpr: canvas.width / view.cssW,
        cam: WB.peek().cam.vw === view.cssW && WB.peek().cam.vh === view.cssH })`);
      assert.deepEqual(r, { game: true, wbf: true, chips: ['cannon', 'mortar', 'cluster', 'napalm'], fire: { disabled: false, label: 'FIRE' }, clock: true, dpr: 2, cam: true });
    });

    await t('c13 FIRE sends one frame and waits for the server', async () => {
      await cdp.ev(RECORD);
      const r = await cdp.ev(`(() => {
        setAim(45.3, 80);
        $('fireBtn').click();
        const at = { disabled: $('fireBtn').disabled, label: document.querySelector('#fireBtn .fb-label').textContent };
        $('fireBtn').click();
        return { fires: __tx.filter((m) => m.op === 'fire'), at };
      })()`);
      assert.deepEqual(r.fires.map(strip), [{ type: 'wb', op: 'fire', w: 'cannon', a: 453, p: 80, f: 1 }]);
      assert.deepEqual(r.at, { disabled: true, label: 'FIRE' });
      // the you frame brings the reload's end: the ring and the number on the cap run to it
      await cdp.ev(`(handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: Math.round(WB.now()) + 5000, fuel: 4500, stun: 0 }), true)`);
      await sleep(150);
      const a = await cdp.ev(`({ fire: WB.peek().fire, label: document.querySelector('#fireBtn .fb-label').textContent, disabled: $('fireBtn').disabled })`);
      await sleep(1100);
      const b = await cdp.ev(`({ fire: WB.peek().fire, label: document.querySelector('#fireBtn .fb-label').textContent, disabled: $('fireBtn').disabled })`);
      assert.deepEqual({ label: a.label, disabled: a.disabled, fl: a.fire.label }, { label: '5', disabled: true, fl: '5' });
      assert.ok(a.fire.frac >= 0 && a.fire.frac < 0.1, 'ring at ' + a.fire.frac);
      assert.deepEqual({ label: b.label, disabled: b.disabled }, { label: '4', disabled: true });
      assert.ok(b.fire.frac > 0.2 && b.fire.frac < 0.35, 'ring at ' + b.fire.frac);
      // a tap while it reloads sends nothing; the reload's end brings FIRE back
      const n = await cdp.ev(`($('fireBtn').click(), __tx.filter((m) => m.op === 'fire').length)`);
      assert.equal(n, 1);
      await cdp.ev(`(handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: 0, fuel: 4500, stun: 0 }), true)`);
      if (!(await cdp.until(`!$('fireBtn').disabled && document.querySelector('#fireBtn .fb-label').textContent === 'FIRE'`, 3000))) throw new Error('FIRE did not come back');
    });

    await t('c13 driving sends press and release, at most 10 a second', async () => {
      await cdp.ev(RECORD);
      const x0 = await cdp.ev('WB.peek().pred.x');
      await cdp.ev(`$('moveRight').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))`);
      await sleep(2000);
      const r = await cdp.ev(`($('moveRight').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true })),
        { drives: __tx.filter((m) => m.op === 'drive').map((m) => m.d), x: WB.peek().pred.x, fuel: WB.peek().fuel })`);
      assert.deepEqual(r.drives, [1, 0]);
      const moved = r.x - x0;
      // 60 units a 45 ms tick for the 2 s held (44 ticks, give or take the CDP round trips)
      assert.ok(moved >= 40 * 60 && moved <= 48 * 60 && moved % 60 === 0, 'the prediction drove ' + moved + ' units');
      assert.equal(r.fuel, 4500 - moved, 'a unit of fuel a unit driven');
      // 30 presses and releases in 1 s: at most 10 frames a second, and the last one is the release
      await cdp.ev(RECORD);
      const t0 = await cdp.ev(`new Promise((res) => { const b = $('moveRight'), t0 = performance.now(); let i = 0;
        const step = () => { b.dispatchEvent(new PointerEvent(i % 2 ? 'pointerup' : 'pointerdown', { bubbles: true, cancelable: true })); if (++i < 30) setTimeout(step, 33); else res(t0); };
        step(); })`);
      await sleep(600);
      const d = await cdp.ev(`__tx.filter((m) => m.op === 'drive').map((m) => ({ d: m.d, t: m.__t }))`);
      const inSecond = d.filter((x) => x.t - t0 < 1000).length;
      assert.ok(inSecond >= 2 && inSecond <= 10, inSecond + ' drive frames in the toggling second');
      for (let i = 0; i + 10 < d.length; i++) assert.ok(d[i + 10].t - d[i].t >= 1000, 'eleven drive frames inside one second');
      for (let i = 1; i < d.length; i++) assert.notEqual(d[i].d, d[i - 1].d, 'a drive frame repeated the last one');
      assert.equal(d[d.length - 1].d, 0, 'the release was not the last frame sent');
    });

    await t('c13 aim at most 4 a second', async () => {
      await cdp.ev(RECORD);
      const at = await cdp.ev(`(() => { const r = canvas.getBoundingClientRect(); const x = r.left + r.width * 0.5, y = r.top + r.height * 0.3;
        return { x, y, top: document.elementFromPoint(x, y) === canvas }; })()`);
      assert.ok(at.top, 'the canvas is not on top at the aim point');
      // 60 moves on a 16 ms beat (the last at 960 ms), the pull swinging round
      // the anchor from 10 to 80 degrees below it, so every move turns the aim.
      // The pointer events are made in the page on a timer: CDP's own mouse
      // events are delivered a frame at a time, so on a 30 fps run (Energy
      // Saver on a low battery) 60 of them take 2 s, not 1.
      const span = await cdp.ev(`new Promise((res) => {
        const R = 80, x0 = ${at.x}, y0 = ${at.y};
        const ev = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        const pt = (i) => { const th = ((10 + (70 * (i - 1)) / 59) * Math.PI) / 180; return [x0 - R * Math.cos(th), y0 + R * Math.sin(th)]; };
        ev('pointerdown', x0, y0);
        const t0 = performance.now();
        let i = 0;
        const step = () => {
          ev('pointermove', ...pt(++i));
          if (i < 60) setTimeout(step, Math.max(0, t0 + (i + 1) * 16 - performance.now()));
          else { const span = performance.now() - t0; ev('pointerup', ...pt(60)); res(span); }
        };
        setTimeout(step, 16);
      })`);
      await sleep(700);
      const r = await cdp.ev(`({ aims: __tx.filter((m) => m.op === 'aim').map((m) => ({ a: m.a, t: m.__t })), final: Math.round(myAim().angle * 10), mine: WB.peek().aim })`);
      assert.ok(span >= 900 && span <= 1040, 'the 60 moves took ' + span.toFixed(0) + ' ms, not about 1 s');
      assert.ok(r.aims.length >= 2 && r.aims.length <= 4, r.aims.length + ' aim frames for 60 moves in ' + span.toFixed(0) + ' ms');
      for (let i = 0; i + 4 < r.aims.length; i++) assert.ok(r.aims[i + 4].t - r.aims[i].t >= 1000, 'five aim frames inside one second');
      for (let i = 1; i < r.aims.length; i++) assert.ok(r.aims[i].t - r.aims[i - 1].t >= 250, 'two aim frames ' + (r.aims[i].t - r.aims[i - 1].t).toFixed(0) + ' ms apart');
      assert.equal(r.aims[r.aims.length - 1].a, r.final, 'the last aim frame is not the final aim');
      assert.equal(Math.round(r.mine.angle * 10), r.final);
    });

    await t('c13 ping on entering and every 10 s', async () => {
      await cdp.ev(RECORD);
      const t0 = await cdp.ev(`(() => { const t = performance.now(); handle(${JSON.stringify(snapOf({ ev: 2 }))}); return t; })()`);
      await sleep(10700);
      const p = await cdp.ev(`__tx.filter((m) => m.op === 'ping' && m.__t >= ${t0}).map((m) => ({ c: m.c, t: m.__t }))`);
      assert.ok(p.length >= 2, p.length + ' pings');
      assert.ok(p[0].t - t0 >= 0 && p[0].t - t0 <= 100, 'the first ping went ' + (p[0].t - t0).toFixed(0) + ' ms after the snap');
      assert.ok(Math.abs(p[1].t - p[0].t - 10000) <= 300, 'the next ping went ' + (p[1].t - p[0].t).toFixed(0) + ' ms after the first');
      for (const x of p) assert.ok(Math.abs(x.c - x.t) < 5, 'a ping carries the client clock it left at');
    });

    await t('c13 reconnect resumes the fight, not the held match', async () => {
      const held = JSON.stringify({ code: 'HELD', token: 'tok-held' });
      const r = await cdp.ev(`(async () => {
        localStorage.setItem('cc_resume', ${JSON.stringify(held)});
        const sent = [];
        class Stand { constructor(url) { this.url = url; this.readyState = 0; window.__stand = this; } send(s) { sent.push(JSON.parse(s)); } close() { this.readyState = 3; } }
        const Real = window.WebSocket, keep = S.ws;
        window.WebSocket = Stand;
        try { S.ws = null; window.__connect(); } finally { window.WebSocket = Real; }
        const ws = window.__stand;
        ws.readyState = 1; ws.onopen();
        const t0 = performance.now();
        while (performance.now() - t0 < 10000 && !sent.some((m) => m.type === 'wb')) await new Promise((res) => setTimeout(res, 50));
        await new Promise((res) => setTimeout(res, 300));
        S.ws = keep;
        return { kinds: sent.map((m) => m.type + (m.op ? ':' + m.op : '')), wb: sent.filter((m) => m.type === 'wb'), held: localStorage.getItem('cc_resume'), active: wbActive() };
      })()`);
      assert.deepEqual(r.wb, [{ type: 'wb', op: 'resume' }]);
      assert.ok(!r.kinds.includes('resume'), 'the held match was resumed: ' + r.kinds.join(', '));
      assert.equal(r.held, held, 'cc_resume was not kept');
      assert.equal(r.active, true);
      const hello = r.kinds.indexOf('hello');
      if (hello >= 0) assert.ok(hello < r.kinds.indexOf('wb:resume'), 'the fight resume went before the hello: ' + r.kinds.join(', '));
      await cdp.ev(`(localStorage.removeItem('cc_resume'), true)`);
    });

    await t('c13 return from background', async () => {
      const st = storm({ n: 50, seconds: 20, seed: 3 });
      st.snap.ev = 3;
      // your own blasts landing just before the return: only one of them may flash
      const own = [0, 1, 2].map((i) => impactFrame({ id: 7000 + i, by: 'AA', hp: 50000, max: 100000, burst: [24900 + i * 200, 3000, 400] }));
      const frames = [...st.frames.map((x) => x.m), ...own];
      await cdp.ev(RECORD);
      await cdp.ev(`(handle(${JSON.stringify(st.snap)}), true)`);
      if (!(await cdp.until(`wbActive() && WB.peek().f.ev === 3 && WB.peek().drawnAt !== null`, 10000))) throw new Error('the storm fight never drew');
      // hidden: no animation frames, document.hidden, the held match's terrain
      // standing in (so only the fight guard can keep the interval off it)
      await cdp.ev(`(() => {
        window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        window.__adv = 0; window.__advReal = window.advanceAnim; window.advanceAnim = () => { window.__adv++; };
        window.__terrainKeep = S.terrain; S.terrain = new Array(64).fill(1000);
        window.__connKeep = window.connect; window.__reconn = 0; window.connect = () => { window.__reconn++; };
        return true;
      })()`);
      await cdp.ev(`(() => { for (const f of ${JSON.stringify(frames)}) handle(f); return true; })()`);
      await sleep(1300);   // the hidden-tab interval runs three times
      const back = await cdp.ev(`new Promise((res) => {
        const p = performance.now();
        WB.sync.sample(p, ${SERVER0 + 20100}, p);
        __tx.length = 0;
        delete document.hidden; delete document.visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
        window.requestAnimationFrame = window.__raf;
        requestAnimationFrame(frame);
        const t0 = performance.now(), seen = new Set(); let last = lastFlashAt, frames = 0;
        const loop = () => {
          frames++;
          if (lastFlashAt !== last) { seen.add(lastFlashAt); last = lastFlashAt; }
          if (performance.now() - t0 < 1000) requestAnimationFrame(loop);
          else {
            const P = WB.peek();
            import('/wb/wb-clock.js').then((C) => res({ flashes: seen.size, frames, t0, drawnAt: P.drawnAt,
              drawn: P.shells.at(P.drawnAt, { max: 1e9 }).map((s) => s.id),
              clock: document.querySelector('#wbHud .wbclk').textContent, want: C.mmss(C.fightClock(P.f.clock, P.drawnAt).left),
              pings: __tx.filter((m) => m.op === 'ping').map((m) => m.__t - t0) }));
          }
        };
        requestAnimationFrame(loop);
      })`);
      assert.ok(back.frames > 5, 'only ' + back.frames + ' frames after the return');
      assert.ok(back.flashes <= 1, back.flashes + ' flash onsets in the second after the return');
      // the shells drawn are those still in flight at server now: fired, not landed, not past their end
      const landed = new Set(frames.filter((m) => m.op === 'impact').map((m) => m.id));
      const flying = new Set(frames.filter((m) => m.op === 'shot' && m.t0 <= back.drawnAt && !landed.has(m.id) && m.t0 + Math.round((m.ends[0][2] * 1000) / PLAYBACK_HZ) > back.drawnAt).map((m) => m.id));
      assert.ok(back.drawn.length > 0 && flying.size > 0, 'no shell in flight to draw');
      for (const id of back.drawn) assert.ok(flying.has(id), 'shell ' + id + ' is drawn but is not in flight at server now');
      assert.equal(back.clock, back.want);
      assert.ok(back.pings.length === 1 && back.pings[0] >= -5 && back.pings[0] < 100, 'the return pinged at ' + back.pings.join(', '));
      await sleep(2300);
      const after = await cdp.ev(`({ reconn: window.__reconn, adv: window.__adv })`);
      assert.equal(after.reconn, 1, 'no pong in 2 s did not open a new socket');
      assert.equal(after.adv, 0, 'the hidden-tab interval stepped the held match ' + after.adv + ' times');
      // a pong inside the 2 s keeps the socket
      await cdp.ev(RECORD);
      await cdp.ev(`(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); return true; })()`);
      await sleep(300);
      await cdp.ev(`(() => { const p = __tx.filter((m) => m.op === 'ping').pop(); handle({ type: 'wb', op: 'pong', c: p.c, now: Math.round(WB.now()) }); return true; })()`);
      await sleep(2200);
      assert.equal(await cdp.ev('window.__reconn'), 1, 'a socket that answered was closed');
      await cdp.ev(`(() => { window.advanceAnim = window.__advReal; S.terrain = window.__terrainKeep; window.connect = window.__connKeep; return true; })()`);
      await cdp.ev(RECORD);
    });

    await t('c13 dock toggle mid-fight', async () => {
      await cdp.ev(`(setDockCollapsed(false, false), true)`);
      await sleep(300);
      const r = await cdp.ev(`new Promise((res) => {
        window.__wbPerf = true;
        const A = WB_ARENAS[WB.peek().f.arenaId], real = A.draw, log = [];
        A.draw = function (g, w, h, t, o) { log.push({ w, h, vw: view.cssW, vh: view.cssH, hud: o.hud ? o.hud.map((q) => ({ ...q })) : null, marks: (window.__wbMarks || []).slice() }); return real.apply(this, arguments); };
        const before = { vw: view.cssW, vh: view.cssH };
        setDockCollapsed(true, false);
        let n = 0;
        const loop = () => {
          if (++n < 20) { requestAnimationFrame(loop); return; }
          A.draw = real;
          // the HUD's first keep-out is your chip (the clock is in the boss bar, above the canvas, since C14)
          const c = canvas.getBoundingClientRect(), k = document.querySelector('#wbHud .you').getBoundingClientRect();
          const Fr = WB_GEOM.fitFrame(view.cssW, view.cssH);
          const hudFrac = { l: (k.left - c.left - Fr.ox) / Fr.fw, t: (k.top - c.top - Fr.oy) / Fr.fh, r: (k.right - c.left - Fr.ox) / Fr.fw, b: (k.bottom - c.top - Fr.oy) / Fr.fh };
          res({ before, after: { vw: view.cssW, vh: view.cssH }, log, hudFrac, fw: Fr.fw, fh: Fr.fh, cam: { vw: WB.peek().cam.vw, vh: WB.peek().cam.vh, zb: WB.peek().cam.zb } });
        };
        requestAnimationFrame(loop);
      })`);
      assert.ok(r.after.vh > r.before.vh, 'collapsing the dock did not grow the view: ' + JSON.stringify(r));
      const first = r.log.find((e) => e.vw === r.after.vw && e.vh === r.after.vh);
      assert.ok(first, 'no frame was drawn at the new size');
      // the first frame drawn at the new size already has the new frame, scale and HUD keep-out
      assert.ok(Math.abs(first.w - r.fw) < 1e-9 && Math.abs(first.h - r.fh) < 1e-9, 'the arena was drawn at ' + first.w + ' x ' + first.h);
      const U = Math.min(0.08 * first.h, 0.0368 * first.w);
      assert.ok(Math.abs(U - 0.08 * r.after.vh) <= 0.01, 'U ' + U + ' at a view ' + r.after.vh + ' high');
      assert.ok(first.hud && first.hud.length >= 1, 'no HUD keep-out reached the arena');
      const h = first.hud[0];
      for (const k of ['l', 't', 'r', 'b']) assert.ok(Math.abs(h[k] - r.hudFrac[k]) * (k === 'l' || k === 'r' ? r.fw : r.fh) <= 1, 'o.hud.' + k + ' ' + h[k] + ' against your chip at ' + r.hudFrac[k]);
      assert.deepEqual({ vw: r.cam.vw, vh: r.cam.vh }, r.after);
      assert.ok(Math.abs(r.cam.zb - zBase(r.after.vw, r.after.vh)) < 1e-12, 'z_base did not follow the view');
      // the edge markers keep clear of the HUD: the camera panned off the boss and your tank
      await cdp.ev(`(WB.gesture('pan', { dx: -900 }), true)`);
      await sleep(300);
      const m = await cdp.ev(`new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const c = canvas.getBoundingClientRect(), huds = [...document.querySelectorAll('#wbHud .wbk')].filter((e) => !e.hidden && e.offsetWidth > 0).map((e) => { const k = e.getBoundingClientRect(); return { l: k.left - c.left, t: k.top - c.top, r: k.right - c.left, b: k.bottom - c.top }; });
        res({ marks: (window.__wbMarks || []).map((q) => ({ x: q.x, y: q.y, ang: q.ang, size: q.size, kind: q.kind })), huds });
      })))`);
      assert.ok(m.marks.length >= 1, 'no edge marker to test');
      for (const q of m.marks) {
        const cx = q.x - (q.size / 2) * Math.cos(q.ang), cy = q.y - (q.size / 2) * Math.sin(q.ang);
        const b = { l: cx - q.size / 2, t: cy - q.size / 2, r: cx + q.size / 2, b: cy + q.size / 2 };
        for (const hh of m.huds) assert.ok(b.r <= hh.l || hh.r <= b.l || b.b <= hh.t || hh.b <= b.t, q.kind + ' marker under the HUD');
      }
      await cdp.ev(`(window.__wbPerf = false, setDockCollapsed(false, false), true)`);
    });

    await t('c13 the first frame after joining a boss framing cuts to it', async () => {
      // The cinema (task C15) asks for a pan each frame; a player who joins in
      // the middle of one meets it at once. What the first frame did is read
      // on the second call, before the second frame's camera step.
      const r = await cdp.ev(`new Promise((res) => {
        let calls = 0;
        WB.cinema.boss = () => {
          if (++calls === 2) { const c = WB.peek().cam; WB.cinema.boss = null; res({ cx: c.cx, trip: c.boss && { ...c.boss.trip } }); }
          return { target: { cx: 30000, cy: 2760, z: WB.peek().cam.zb }, trip: { kind: 'pan', ms: 800 } };
        };
        handle(${JSON.stringify(snapOf({ ev: 4 }))});
        setTimeout(() => { WB.cinema.boss = null; res(null); }, 5000);
      })`);
      assert.ok(r, 'the cinema hook was never asked twice');
      assert.deepEqual(r.trip, { kind: 'cut', ms: 0 });
      assert.ok(Math.abs(r.cx - 30000) < 1, 'the first frame put the camera at ' + r.cx + ', not on the framing');
    });

    await t('c13 two fingers pinch and pan the fight camera', async () => {
      await openFight({ ev: 5 });
      await cdp.ev(RECORD);
      const at = await cdp.ev(`({ z: WB.peek().cam.z, cx: WB.peek().cam.cx })`);
      // two pointers on the canvas, spreading and moving right together
      await cdp.ev(`new Promise((res) => {
        const r = canvas.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const ev = (type, id, px) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: px, clientY: y, bubbles: true, cancelable: true }));
        ev('pointerdown', 1, x - 40); ev('pointerdown', 2, x + 40);
        let i = 0;
        const step = () => {
          i++;
          ev('pointermove', 1, x - 40 - i * 8 + i * 10); ev('pointermove', 2, x + 40 + i * 8 + i * 10);
          if (i < 8) setTimeout(step, 20); else { ev('pointerup', 1, x - 104 + 80); ev('pointerup', 2, x + 104 + 80); setTimeout(res, 200); }
        };
        setTimeout(step, 20);
      })`);
      const r = await cdp.ev(`({ z: WB.peek().cam.z, cx: WB.peek().cam.cx, hold: !!WB.peek().cam.hold, aimed: __tx.some((m) => m.op === 'aim') })`);
      assert.ok(r.z > at.z * 1.2, 'the pinch did not zoom: ' + at.z + ' -> ' + r.z);
      assert.equal(r.hold, true, 'the view is not held where the fingers left it');
      assert.equal(r.aimed, false, 'two fingers aimed the tank');
      // driving lets the view go
      await cdp.ev(`(WB.gesture('drive', { d: -1 }), true)`);
      await sleep(250);
      await cdp.ev(`(WB.gesture('drive', { d: 0 }), true)`);
      await sleep(50);
      assert.equal(await cdp.ev('!!WB.peek().cam.hold'), false, 'driving did not release the held view');
    });

    await t('c13 idle, moved and the notices', async () => {
      // every toast the page shows, as it is added (the long ones stay 5 s, so counting what is on screen would race)
      await cdp.ev(`(() => { window.__toasts = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes)
        if (n.classList && n.classList.contains('toast-item')) window.__toasts.push({ text: n.textContent, long: n.classList.contains('long') }); }).observe($('toast'), { childList: true }); return true; })()`);
      const toastN = () => cdp.ev('window.__toasts.length');
      const lastToast = () => cdp.ev('window.__toasts[window.__toasts.length - 1] || null');
      const held = { code: 'IDLE', token: 'tok-idle' };
      await openFight({ ev: 6 });
      await cdp.ev(`(${RECORD}, localStorage.setItem('cc_resume', ${JSON.stringify(JSON.stringify(held))}), handle({ type: 'wb', op: 'idle' }), true)`);
      let r = await cdp.ev(`({ active: wbActive(), wbf: $('game').classList.contains('wbf'), sent: __tx.map(({ __t, ...m }) => m) })`);
      assert.deepEqual(await lastToast(), { text: TEXT.idle, long: true });
      assert.deepEqual(r, { active: false, wbf: false, sent: [{ type: 'resume', ...held }] });
      await cdp.ev(`(localStorage.removeItem('cc_resume'), true)`);
      // the same notice as a left frame for your own handle
      await openFight({ ev: 7 });
      let n0 = await toastN();
      await cdp.ev(`(handle(${JSON.stringify(leftFrame({ h: 'AA', why: 'idle' }))}), true)`);
      assert.equal(await cdp.ev('wbActive()'), false);
      assert.equal(await toastN(), n0 + 1);
      assert.deepEqual(await lastToast(), { text: TEXT.idle, long: true });
      // moved: out with no toast, as an op or as a left frame
      for (const [ev, m] of [[8, { type: 'wb', op: 'moved' }], [9, leftFrame({ h: 'AA', why: 'moved' })]]) {
        await openFight({ ev });
        n0 = await toastN();
        await cdp.ev(`(handle(${JSON.stringify(m)}), true)`);
        assert.equal(await cdp.ev('wbActive()'), false, m.op + ' left the fight open');
        assert.equal(await toastN(), n0, m.op + ' raised a toast');
      }
      // someone else leaving changes nothing of yours
      await openFight({ ev: 10 });
      await cdp.ev(`(handle(${JSON.stringify(leftFrame({ h: hOf(1), why: 'idle' }))}), true)`);
      assert.equal(await cdp.ev('wbActive()'), true);
      // the restart notice, with its countdown, then without one
      n0 = await toastN();
      await cdp.ev(`(handle({ type: 'wb', op: 'resumeIn', ms: 61000 }), true)`);
      await sleep(250);
      r = await cdp.ev(`({ shown: !document.querySelector('#wbHud .wbn').hidden, text: document.querySelector('#wbHud .wbn-t').textContent, count: document.querySelector('#wbHud .wbn-c').textContent })`);
      assert.deepEqual({ shown: r.shown, text: r.text }, { shown: true, text: TEXT.restart });
      assert.ok(r.count === '01:00' || r.count === '01:01', 'countdown ' + r.count);
      await cdp.ev(`(handle({ type: 'wb', op: 'busy', why: 'recovering' }), true)`);
      await sleep(150);
      r = await cdp.ev(`({ text: document.querySelector('#wbHud .wbn-t').textContent, count: document.querySelector('#wbHud .wbn-c').textContent })`);
      assert.deepEqual(r, { text: TEXT.restart, count: '' });
      assert.equal(await toastN(), n0, 'a notice in the fight raised a toast');
      // the join refusals, and a bad frame reported without a word to the player
      await cdp.ev(`(handle({ type: 'wb', op: 'busy', why: 'address' }), true)`);
      assert.deepEqual(await lastToast(), { text: TEXT.address, long: true });
      await cdp.ev(`(handle({ type: 'wb', op: 'full' }), true)`);
      assert.deepEqual(await lastToast(), { text: TEXT.full, long: true });
      n0 = await toastN();
      r = await cdp.ev(`(() => { const real = window.reportClientError, got = []; window.reportClientError = (w, e) => got.push([w, e && e.message]);
        try { handle({ type: 'wb', op: 'busy', why: 'input' }); } finally { window.reportClientError = real; } return got; })()`);
      assert.equal(r.length, 1);
      assert.equal(r[0][0], 'wb busy input');
      assert.equal(await toastN(), n0, 'a refused frame raised a toast');
      // with no fight open the restart notice is a toast
      await cdp.ev(`(handle({ type: 'wb', op: 'idle' }), true)`);
      await cdp.ev(`(handle({ type: 'wb', op: 'resumeIn', ms: 50000 }), true)`);
      assert.deepEqual(await lastToast(), { text: TEXT.restart, long: true });
    });
    await t('c13 leave asks first', async () => {
      await openFight({ ev: 11 });
      await cdp.ev(RECORD);
      const ask = `({ open: !$('confirmLeave').classList.contains('hidden'), title: document.querySelector('#confirmLeave .result').textContent,
        line: document.querySelector('#confirmLeave p').textContent, yes: $('leaveYesBtn').textContent, no: $('stayBtn').textContent })`;
      const a = await cdp.ev(`($('leaveBtn').click(), ${ask})`);
      assert.deepEqual(a, { open: true, title: 'Leave the fight?', line: 'You can come back while it lasts.', yes: 'Leave', no: 'Stay' });
      const b = await cdp.ev(`($('stayBtn').click(), { ...${ask}, active: wbActive(), sent: __tx.length })`);
      assert.deepEqual(b, { open: false, title: 'Leave the game?', line: "You'll forfeit this match and return to the menu.", yes: 'Leave game', no: 'Keep playing', active: true, sent: 0 });
      const c = await cdp.ev(`(window.__samePage = 1, $('leaveBtn').click(), $('leaveYesBtn').click(), { ...${ask}, active: wbActive(), wbf: $('game').classList.contains('wbf'), sent: __tx.map(({ __t, ...m }) => m), page: window.__samePage === 1 })`);
      assert.deepEqual(c, { open: false, title: 'Leave the game?', line: "You'll forfeit this match and return to the menu.", yes: 'Leave game', no: 'Keep playing', active: false, wbf: false, sent: [{ type: 'wb', op: 'leave' }], page: true });
    });

    await t('c13 the arena art keeps to its memory at DPR 3', async () => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 3, mobile: false });
      if (!(await cdp.until('devicePixelRatio === 3', 5000))) throw new Error('the DPR-3 emulation never took');
      await cdp.ev(`(setDockCollapsed(true, false), true)`);
      // High, set as a player sets it: the art's worst case. Under Auto this
      // pan's frames (a bake each, back to back) read as slow, and Arena
      // detail (task C22) would step the fight down to Low mid-pan and
      // measure Low's art instead.
      await cdp.ev(`(localStorage.setItem('cc_wb_detail', 'high'), true)`);
      await cdp.ev(`(handle(${JSON.stringify(snapOf({ ev: 12, arenaId: 'skyline', bossId: 'hydra' }))}), true)`);
      if (!(await cdp.until(`wbActive() && WB.peek().f.arenaId === 'skyline' && WB.peek().drawnAt !== null`, 30000, 200))) throw new Error('the Skyline fight never drew');
      // The whole arena and back, a frame each 1/60 s, each frame the fight's
      // own (WB.frame), so the art bakes its tiles into their pools as it would
      // for a player panning along the field. 5,333 world units a second is
      // four times wb_render's c8 pan (1,333): measured both ways for C13, the
      // pools held the same 56.5 MB, in a quarter of the time (17 s, not 69).
      const SPEED = 5333;
      await cdp.ev(`(WB.gesture('pan', { dx: -1e6 }), WB.frame(1 / 60, performance.now()), true)`);
      let max = 0, frames = 0;
      const t0 = Date.now();
      for (const dir of [1, -1]) {
        for (let end = false; !end;) {
          const r = await cdp.ev(`(() => {
            const A = WB_ARENAS.skyline, c = WB.peek().cam; let max = 0, n = 0;
            for (; n < 240; n++) {
              const was = c.cx;
              WB.gesture('pan', { dx: ${dir} * ${SPEED} / 60 * c.z });
              WB.frame(1 / 60, performance.now());
              max = Math.max(max, A.cacheBytes());
              if (c.cx === was) return { max, n: n + 1, end: true };
            }
            return { max, n, end: false };
          })()`);
          max = Math.max(max, r.max); frames += r.n; end = r.end;
          if (frames > 8000) throw new Error('the pan never reached the end of the arena');
        }
      }
      const r = await cdp.ev(`({ dpr: canvas.width / view.cssW, vw: view.cssW, vh: view.cssH, bytes: WB_ARENAS.skyline.cacheBytes(), level: WB.peek().level })`);
      await cdp.ev(`(localStorage.removeItem('cc_wb_detail'), true)`);
      assert.equal(r.level, 2, 'the art was measured at Arena detail level ' + r.level);
      max = Math.max(max, r.bytes);
      console.log(`  note -- skyline ${r.vw}x${r.vh} on a DPR-3 screen: the canvas at DPR ${r.dpr}, the arena art held ${(max / 1048576).toFixed(1)} MB at most over ${frames} frames (${Date.now() - t0} ms)`);
      assert.ok(r.dpr <= 2, 'the fight canvas is at DPR ' + r.dpr);
      assert.ok(max <= 64 * 1048576, 'the arena art holds ' + (max / 1048576).toFixed(1) + ' MB (at most 64)');
      await cdp.ev(`(setDockCollapsed(false, false), true)`);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
    });

    await t('c13 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c14: the fight HUD -------------------------------------------------------
// WHY c14 EXISTS. The HUD (public/wb/wb-hud.js) is the approved section B
// screen drawn as DOM over the fight, and every number on it must be the one
// every other player sees at the server time of the frame drawn: the boss bar
// and its merge, the clock that holds through the merge, your share and its
// kill-credit coin, FIRE's reload ring inside the H05 button's own scale, the
// destroyed countdown, the pops, the first-time card once, and the match's own
// HUD standing down while a fight is open. Time is driven, not waited for:
// FROZEN holds the page's clock still (performance.now, which is both the
// controller's client clock and the HUD's own animation clock) for one
// synchronous evaluate, so no real frame can run between a frame drawn at a
// chosen server time and the DOM read after it; the real clock is put back
// in `finally`. Only the tick's CSS flash is sampled on the real clock.
if (want('c14')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const AMMO = { mortar: 2, cluster: 2, napalm: 2 };
  let EV = 100;
  // A fight opened by a snap (a new ev each time, so the last one is torn
  // down and this one mounted), once its first frame is drawn.
  const openFight = async (o = {}) => {
    const snap = snapFrame({ ammo: AMMO, ...o, ev: ++EV });
    await cdp.ev(`(handle(${JSON.stringify(snap)}), true)`);
    if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev} && WB.peek().drawnAt !== null`, 30000, 150))) throw new Error('fight ' + snap.ev + ' never drew a frame');
    return snap;
  };
  // body runs with the clock frozen: at(S) draws a frame at server time S,
  // step(ms) moves the clock on and draws a frame ms later.
  const FROZEN = (body) => `(() => {
    let T = performance.now();
    performance.now = () => T;
    const at = (S) => { T += S - WB.now(); WB.frame(0, T); return T; };
    const step = (ms) => { T += ms; WB.frame(ms / 1000, T); return T; };
    const q = (s) => document.querySelector(s);
    try { ${body} } finally { delete performance.now; }
  })()`;
  const nowS = () => cdp.ev('Math.round(WB.now())');
  // prefers-reduced-motion as the player sets it; app.js's MOTION_OK follows the media query
  const motion = async (reduced) => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    if (!(await cdp.until(`MOTION_OK === ${!reduced}`, 5000))) throw new Error('MOTION_OK did not follow the media query');
  };
  // Spec 2.4 item 10, both columns verbatim.
  const MERGE_LINES = {
    hydra: ['15+ players: its spark snakes braid into new necks. Firing and the clock pause.', 'Nine heads, one health bar, a new weapon: Laser Grid. Firing resumes in a moment.'],
    cratermaw: ['15+ players: its armour flies in and locks on. Firing and the clock pause.', 'Suited up, one health bar, new weapons: Orbital Drill and Crown Grinder. Firing resumes in a moment.'],
    scorpion: ['15+ players: crystal armour flies in and locks on. Firing and the clock pause.', 'Two tails, one health bar, new weapons: Twin Stinger Beams and Claw Mortar. Firing resumes in a moment.'],
    stormwing: ['15+ players: its storm armour flies in and locks on. Firing and the clock pause.', 'Jet engines lit, one health bar, a new weapon: Railstorm. Firing resumes in a moment.'],
    warden: ['15+ players: its relics fly in and lock on. Firing and the clock pause.', 'Great arms raised, one health bar, new weapons: Black Sun and Sun Chakrams. Firing resumes in a moment.'],
  };
  // Spec 2.3, the first-time card's four lines.
  const CARD = [
    'Everyone fires at once. After each shot you reload for 5 seconds.',
    'Red on the ground means a big attack lands there in 1.5 seconds. Drive out.',
    'Hit the glowing weak spot for double damage. Three players on it within a second is a VOLLEY: +25% each.',
    'Deal 1% of its health to earn kill credit.',
  ];
  // CSS matrix3d (column-major) of perspective(d) rotateY(a) translateY(t):
  // columns [c, 0, -s, s/d], [0, 1, 0, 0], [s, 0, c, -c/d], [0, t, 0, 1].
  const m3d = (s) => { const m = /^matrix3d\((.*)\)$/.exec(s); return m ? m[1].split(',').map(Number) : null; };
  const near = (a, b, e) => Math.abs(a - b) <= e;
  const rgb = (s) => (String(s).match(/[\d.]+/g) || []).map(Number);

  try {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: `try { localStorage.setItem('cc_wb_seen', '1'); } catch {}` });
    await stubSocket(cdp);
    const fuel0 = await cdp.ev(`$('fuelBar').style.width`);

    await t('c14 the boss bar', async () => {
      await openFight({ lv: 3, arenaId: 'skyline', bossId: 'hydra', hpFrac: 0.62 });
      const r = await cdp.ev(FROZEN(`at(WB.now());
        const bt = q('#wbHud .bt').getBoundingClientRect(), inner = bt.width - 2;
        const tick = (s) => { const k = q('#wbHud .bt ' + s).getBoundingClientRect(); return (k.left + k.width / 2 - (bt.left + 1)) / inner; };
        const bar = q('#wbHud .whud').getBoundingClientRect(), cv = canvas.getBoundingClientRect();
        return { lvb: q('#wbHud .lvb').textContent, lvbBg: getComputedStyle(q('#wbHud .lvb')).backgroundColor,
          pips: [...document.querySelectorAll('#wbHud .pips polygon')].map((p) => p.getAttribute('fill')),
          word: q('#wbHud .lw').textContent, wordColor: getComputedStyle(q('#wbHud .lw')).color, name: q('#wbHud .bn').textContent,
          t66: tick('.t66'), t33: tick('.t33'), fill: q('#wbHud .bt > i').style.width, pct: q('#wbHud .bp').textContent,
          above: bar.top >= -0.5 && bar.bottom <= cv.top + 0.5 };`));
      const { t66, t33, ...rest } = r;
      assert.deepEqual(rest, { lvb: 'LVL 3', lvbBg: 'rgb(255, 138, 46)', pips: ['#ff8a2e', '#ff8a2e', '#ff8a2e', 'none', 'none'], word: 'BRUTAL', wordColor: 'rgb(255, 138, 46)', name: 'NEON HYDRA', fill: '62%', pct: '62%', above: true });
      assert.ok(near(t66, 0.66, 0.004) && near(t33, 0.33, 0.004), 'ticks at ' + t66 + ' and ' + t33);
    });

    await t('c14 the merge, for all five bosses', async () => {
      for (const [id, lines] of Object.entries(MERGE_LINES)) {
        const B = BOSSES[id], L = LEVELS[B.level];
        await openFight({ lv: B.level, arenaId: B.arena, bossId: id, hpFrac: 0.4 });
        const A = await nowS();
        await cdp.ev(`(handle(${JSON.stringify(megaFrame({ at: A, xm: 0.3, max: 30000 }))}), true)`);
        const r = await cdp.ev(FROZEN(`const look = (S) => { at(S); const clk = q('#wbHud .clk');
            return { merge: q('#wbHud').classList.contains('st-merge'), h: q('#wbHud .merge .h').textContent, s: q('#wbHud .merge .s').textContent,
              fill: q('#wbHud .bt > i').style.width, lvb: q('#wbHud .lvb').textContent, mega: q('#wbHud .lvb').classList.contains('mega'),
              pips: [...document.querySelectorAll('#wbHud .pips polygon')].map((p) => p.getAttribute('fill')),
              clock: q('#wbHud .clk b').textContent, paused: clk.classList.contains('paused'), pauseIcon: clk.querySelectorAll('svg rect').length === 2 && !clk.querySelector('svg circle'),
              fire: q('#fireBtn .fb-label').textContent, disabled: q('#fireBtn').disabled }; };
          const out = {}; for (const ms of [10, 1000, 3000, 4000, 4590, 4610, 4700, 6500]) out[ms] = look(${A} + ms); return out;`));
        const pips = [0, 1, 2, 3, 4].map((i) => (i < B.level ? L.color : 'none'));
        for (const ms of [10, 1000]) assert.deepEqual({ merge: r[ms].merge, h: r[ms].h, s: r[ms].s }, { merge: true, h: 'MEGA MERGE', s: lines[0] }, id + ' at +' + ms + ' ms');
        assert.deepEqual({ h: r[4700].h, s: r[4700].s }, { h: B.mega, s: lines[1] }, id + ' at +4.7 s');
        assert.deepEqual([r[3000].fill, r[4000].fill, r[4610].fill], ['30%', '65%', '100%'], id + ' bar');
        assert.deepEqual({ lvb: r[4590].lvb, mega: r[4590].mega }, { lvb: 'LVL ' + B.level, mega: false }, id + ' badge before 4.6 s');
        for (const ms of [4610, 4700]) assert.deepEqual({ lvb: r[ms].lvb, mega: r[ms].mega, pips: r[ms].pips }, { lvb: 'MEGA', mega: true, pips }, id + ' badge at +' + ms + ' ms');
        for (const ms of [10, 1000, 4700]) {
          assert.deepEqual({ paused: r[ms].paused, icon: r[ms].pauseIcon, clock: r[ms].clock, fire: r[ms].fire, disabled: r[ms].disabled },
            { paused: true, icon: true, clock: r[10].clock, fire: 'PAUSED', disabled: true }, id + ' held at +' + ms + ' ms');
        }
        assert.deepEqual({ merge: r[6500].merge, paused: r[6500].paused, icon: r[6500].pauseIcon, fire: r[6500].fire, disabled: r[6500].disabled },
          { merge: false, paused: false, icon: false, fire: 'FIRE', disabled: false }, id + ' after the merge');
      }
    });

    await t('c14 the clock and players', async () => {
      await openFight({ n: 23 });
      // the snap's clock reads 08:00 at SERVER0; 17.5 s on, 07:42 (whole seconds, floored)
      const r = await cdp.ev(FROZEN(`at(${SERVER0 + 17500}); return { clock: q('#wbHud .clk b').textContent, ppl: q('#wbHud .ppl').textContent.trim() };`));
      assert.deepEqual(r, { clock: '07:42', ppl: '23 / 50' });
    });

    await t("c14 the YOU chip's coin turns in 3D", async () => {
      const hit = (id, dmg) => impactFrame({ id, by: 'AA', dmg, hp: 9000, max: 10000, burst: [24900, 3000, 300] });
      // the coin as it stands: the face shown and its centre pixel, the body's pose, the rim, the shadow
      const COIN = `const coin = () => { const kc = q('#wbHud .kc'), kc3 = q('#wbHud .kc3'), f = q('#wbHud canvas.kcoin'), b = q('#wbHud canvas.kcb');
          // the target's centre is its amber dot; a quarter down from the top of the tick's face is its green, clear of the tick's stroke
          const px = (cv, fy) => [...cv.getContext('2d').getImageData(cv.width >> 1, Math.round(cv.height * fy), 1, 1).data].slice(0, 3);
          return { earned: kc.classList.contains('earned'), inline: kc3.style.transform, computed: getComputedStyle(kc3).transform,
            front: getComputedStyle(f).visibility, frontPx: px(f, 0.5), backPx: px(b, 0.25), backOpacity: +getComputedStyle(b).opacity,
            faces: getComputedStyle(f).transform + ' | ' + getComputedStyle(b).transform, rim: getComputedStyle(q('#wbHud .kc .kr')).visibility,
            shadow: getComputedStyle(q('#wbHud .kcs')).transform, share: q('#wbHud .you .dv').textContent, label: f.getAttribute('aria-label'),
            credit: q('#wbHud .you').classList.contains('credit') }; };`;
      const amber = (p) => p[0] > 230 && p[1] > 170 && p[1] < 225 && p[2] < 120;
      const green = (p) => p[1] > 150 && p[1] > p[0] + 60 && p[1] > p[2] + 30;
      await openFight({});
      const S0 = await nowS();
      const r = await cdp.ev(FROZEN(`${COIN}
        handle(${JSON.stringify(hit(801, 60))}); at(${S0}); const before = coin();
        handle(${JSON.stringify(hit(802, 40))}); at(${S0 + 20});
        const turn = []; for (let i = 0; i < 10; i++) { step(70); turn.push(coin()); }
        step(200); const after = coin();
        handle(${JSON.stringify(megaFrame({ at: S0 + 2000, xm: 0.6, max: 30000 }))}); at(${S0 + 2000});
        const back = []; for (let i = 0; i < 5; i++) { step(140); back.push(coin()); }
        step(300); const end = coin();
        return { before, turn, after, back, end };`));
      // 0.6%: the amber target, flat
      assert.deepEqual({ earned: r.before.earned, front: r.before.front, inline: r.before.inline, computed: r.before.computed, share: r.before.share, credit: r.before.credit, label: r.before.label },
        { earned: false, front: 'visible', inline: '', computed: 'none', share: '0.6%', credit: false, label: 'Kill credit at 1%: not reached yet' });
      assert.ok(amber(r.before.frontPx), 'the target is not amber: ' + r.before.frontPx);
      // 1.0%: ten frames of a turn about the upright axis, in perspective, never a flat squash
      let last = -1;
      for (const [i, s] of r.turn.entries()) {
        assert.ok(/^perspective\(46px\) rotateY\(-?[\d.]+deg\)/.test(s.inline), 'frame ' + i + ' is not a rotateY under perspective: ' + s.inline);
        const m = m3d(s.computed);
        assert.ok(m && m.length === 16, 'frame ' + i + ' has no 3D matrix: ' + s.computed);
        assert.ok(near(m[1], 0, 1e-6) && near(m[4], 0, 1e-6) && near(m[5], 1, 1e-6) && near(m[6], 0, 1e-6) && near(m[7], 0, 1e-6), 'frame ' + i + ' turns about another axis: ' + s.computed);
        assert.ok(near(Math.hypot(m[0], m[2]), 1, 1e-4), 'frame ' + i + ' scales X by ' + Math.hypot(m[0], m[2]));
        assert.ok(near(Math.hypot(m[3], m[11]), 1 / 46, 1e-6), 'frame ' + i + ' has no 46 px perspective');
        const yaw = Number(/rotateY\((-?[\d.]+)deg\)/.exec(s.inline)[1]);
        const deg = ((Math.atan2(-m[2], m[0]) * 180) / Math.PI + 360) % 360;
        assert.ok(near(deg, ((yaw % 360) + 360) % 360, 0.05) || near(Math.abs(deg - ((yaw % 360) + 360) % 360), 360, 0.05), 'frame ' + i + ' computed ' + deg + ' against ' + yaw);
        assert.ok(yaw > 0 && yaw < 186 && yaw >= last - 6, 'frame ' + i + ' at ' + yaw + ' deg (last ' + last + ')');
        last = yaw;
        assert.equal(s.rim, 'visible', 'frame ' + i + ' turns with no rim');
        const sx = m3d(s.shadow) ? m3d(s.shadow)[0] : rgb(s.shadow)[0];
        assert.ok(sx >= 0.45, 'frame ' + i + ' shadow scaleX ' + sx);
      }
      assert.ok(last > 150, 'the turn never came round: ' + last);
      assert.deepEqual({ earned: r.after.earned, front: r.after.front, inline: r.after.inline, computed: r.after.computed, share: r.after.share, credit: r.after.credit, label: r.after.label, rim: r.after.rim },
        { earned: true, front: 'hidden', inline: '', computed: 'none', share: '1.0%', credit: true, label: 'Kill credit earned: you have dealt 1% or more', rim: 'hidden' });
      assert.ok(green(r.after.backPx), 'the tick is not green: ' + r.after.backPx);
      // the merge drops the share to 0.7%: the coin goes on round, back to the target
      for (const [i, s] of r.back.entries()) {
        const yaw = Number((/rotateY\((-?[\d.]+)deg\)/.exec(s.inline) || [])[1]);
        assert.ok(yaw > 180 && yaw < 372, 'back frame ' + i + ' at ' + yaw + ' (' + s.inline + ')');
      }
      assert.deepEqual({ earned: r.end.earned, front: r.end.front, inline: r.end.inline, share: r.end.share, credit: r.end.credit },
        { earned: false, front: 'visible', inline: '', share: '0.7%', credit: false });

      // reduced motion: the tick fades in over the target where it stands; nothing turns
      await motion(true);
      try {
        await openFight({});
        const S1 = await nowS();
        const c = await cdp.ev(FROZEN(`${COIN}
          handle(${JSON.stringify(hit(811, 60))}); at(${S1}); const before = coin();
          handle(${JSON.stringify(hit(812, 40))}); at(${S1 + 20});
          const fade = []; for (let i = 0; i < 6; i++) { step(70); fade.push(coin()); }
          step(300); const after = coin();
          return { before, fade, after };`));
        const all = [c.before, ...c.fade, c.after];
        for (const s of all) assert.deepEqual({ inline: s.inline, computed: s.computed }, { inline: '', computed: 'none' }, 'the coin moved under reduced motion');
        for (const s of c.fade) assert.equal(s.faces, c.fade[0].faces, 'a face moved under reduced motion');
        const ops = c.fade.map((s) => s.backOpacity);
        assert.ok(ops[0] < 0.5 && ops[ops.length - 1] > 0.9 && ops.every((o, i) => i === 0 || o >= ops[i - 1] - 1e-6), 'the tick did not fade in: ' + ops.join(', '));
        assert.deepEqual({ earned: c.after.earned, share: c.after.share }, { earned: true, share: '1.0%' });
      } finally { await motion(false); }
    });

    await t('c14 the FIRE ring', async () => {
      await openFight({});
      const r = await cdp.ev(FROZEN(`const S = WB.now();
        const look = () => { const ring = q('#fireBtn > svg.cdr'), fg = ring && ring.querySelector('circle.fg');
          return { ring: !!ring, r: fg && fg.getAttribute('r'), sw: fg && fg.getAttribute('stroke-width'), dash: fg && fg.getAttribute('stroke-dasharray'),
            off: fg && Number(fg.getAttribute('stroke-dashoffset')), shown: ring && getComputedStyle(ring).opacity,
            cap: q('#fireBtn .fb-label').textContent, cool: q('#fireBtn').classList.contains('cool'), disabled: q('#fireBtn').disabled }; };
        handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: S + 2400, fuel: 4500, stun: 0 });
        at(S); const a = look();
        handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: 0, fuel: 4500, stun: 0 });
        at(S + 50); const b = look();
        return { a, b };`));
      const { off, ...a } = r.a;
      assert.deepEqual(a, { ring: true, r: '46', sw: '7', dash: '289.03', shown: '1', cap: '3', cool: true, disabled: true });
      assert.ok(near(off, 138.73, 0.5), 'stroke-dashoffset ' + off);
      assert.deepEqual({ ring: r.b.ring, shown: r.b.shown, cap: r.b.cap, cool: r.b.cool, disabled: r.b.disabled }, { ring: true, shown: '0', cap: 'FIRE', cool: false, disabled: false });
    });

    await t('c14 the ring stays inside the button at every size', async () => {
      // [page w, page h, dock collapsed, the --fs that page gives the button]
      const sizes = [[874, 402, false, 104], [750, 402, false, 92], [1180, 820, false, 132], [874, 402, true, 96]];
      try {
        for (const [w, h, collapsed, fs] of sizes) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
          await cdp.ev(`(setDockCollapsed(${collapsed}, false), true)`);
          if (!(await cdp.until(`innerWidth === ${w} && innerHeight === ${h} && view.cssW === ${w}`, 5000))) throw new Error('the page never took ' + w + ' x ' + h);
          const r = await cdp.ev(`new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
            // the sizes as the CSS computes them (typed OM); layout then snaps each box to 1/64 px
            const b = $('fireBtn'), ring = b.querySelector('svg.cdr'), cs = ring.computedStyleMap(), br = b.getBoundingClientRect(), rr = ring.getBoundingClientRect();
            const px = (k) => { const v = cs.get(k); return v && v.unit === 'px' ? v.value : NaN; };
            res({ fs: b.computedStyleMap().get('width').value, left: px('left'), top: px('top'), width: px('width'), height: px('height'),
              b: [br.left, br.top, br.right, br.bottom], g: [rr.left, rr.top, rr.right, rr.bottom] });
          })))`);
          const at = w + ' x ' + h + (collapsed ? ' collapsed' : '');
          assert.equal(r.fs, fs, 'the button at ' + at);
          const u = fs / 210;
          for (const [k, n] of [['left', 4.2], ['top', 4.2], ['width', 201.6], ['height', 201.6]]) {
            assert.ok(Math.abs(r[k] - n * u) <= 0.01, 'the ring ' + k + ' ' + r[k] + ' px is not ' + n + ' x fs/210 (' + (n * u).toFixed(4) + ') at ' + at);
          }
          assert.ok(r.g[0] >= r.b[0] - 0.01 && r.g[1] >= r.b[1] - 0.01 && r.g[2] <= r.b[2] + 0.01 && r.g[3] <= r.b[3] + 0.01, 'the ring ' + r.g + ' is outside the button ' + r.b + ' at ' + at);
        }
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
        await cdp.ev(`(setDockCollapsed(false, false), true)`);
        await cdp.until('innerWidth === 874 && view.cssW === 874', 5000);
      }
    });

    await t('c14 destroyed', async () => {
      await openFight({});
      const S0 = await nowS();
      const r = await cdp.ev(FROZEN(`
        const look = () => ({ dead: q('#wbHud').classList.contains('st-dead'), shown: getComputedStyle(q('#wbHud .respawn')).display !== 'none',
          h: q('#wbHud .respawn .h').textContent, n: q('#wbHud .respawn .n').textContent, s: q('#wbHud .respawn .s').textContent,
          disabled: q('#fireBtn').disabled, off: q('#fireBtn').classList.contains('off'), sx: q('#wbHud .respawn').style.getPropertyValue('--sx') });
        handle(${JSON.stringify(tickFrame({ t: S0 }))});
        handle(${JSON.stringify(hitFrame({ id: 1401, hits: [['AA', 150, 0, 1]] }))});
        at(${S0 + 10}); const a = look();
        at(${S0 + 1010}); const b = look();
        handle(${JSON.stringify(respawnFrame({}))});
        at(${S0 + 1100}); const c = look();
        return { a, b, c };`));
      const { sx, ...a } = r.a;
      assert.deepEqual(a, { dead: true, shown: true, h: 'DESTROYED', n: 'Back in 10', s: 'You come back at a safe spot, full health.', disabled: true, off: true });
      assert.ok(/px$/.test(sx), 'no spotlight on the wreck: ' + sx);
      assert.equal(r.b.n, 'Back in 9');
      assert.deepEqual({ dead: r.c.dead, shown: r.c.shown, off: r.c.off }, { dead: false, shown: false, off: false });
    });

    await t("c14 FIRE's off cap is dimmed once, as approved", async () => {
      // The match's own `.fire-btn:disabled` filter (grayscale .55, brightness
      // .62: "not your turn") must not land on a fight's off cap, PAUSED in the
      // merge and FIRE while destroyed. The approved off look is the face's own
      // filters, the grey word and the .22 band, and the approved screen has no
      // :disabled FIRE rule (spec 6.8, "as on the approved screen"); that filter
      // on top took the word to about 2.5:1. Read on rendered pixels at the
      // word's centre, in real frames (a screenshot needs one): the face with
      // the word hidden, then the word's own colour as a solid block, each
      // through every filter above it. The floor is spec 6.11's 4.5:1 for grey
      // controls. The first approved grey, #8f9bc4, measured 4.21:1 there, so
      // the grey was raised in lightness only (hue and saturation kept; task
      // C14f, ruling C10-N27 (2)) to the smallest value that clears 4.5:1.
      const FLOOR = 4.5;
      const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
      const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const frame = () => cdp.ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
      // the mean of the device pixels under one CSS pixel at (x, y)
      const pixel = async (x, y) => {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: x - 0.5, y: y - 0.5, width: 1, height: 1, scale: 1 } });
        return cdp.ev(`new Promise((res, rej) => { const im = new Image();
          im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height).data, s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k];
            res(s.map((v) => v / (d.length / 4))); };
          im.onerror = () => rej(new Error('the screenshot did not decode')); im.src = 'data:image/png;base64,${data}'; })`);
      };
      const STATE = `(() => { const b = $('fireBtn'), w = b.querySelector('.fb-label'), rg = document.createRange(); rg.selectNodeContents(w); const k = rg.getBoundingClientRect();
        return { cap: w.textContent, off: b.classList.contains('off'), disabled: b.disabled, dead: document.querySelector('#wbHud').classList.contains('st-dead'),
          filters: [b, b.querySelector('.fb-cap'), w].map((e) => getComputedStyle(e).filter), x: k.left + k.width / 2, y: k.top + k.height / 2 }; })()`;
      const WORD = `$('fireBtn').querySelector('.fb-label')`;
      const measure = async () => {
        const s = await cdp.ev(STATE);
        await cdp.ev(`(window.__capCss = ${WORD}.style.cssText, ${WORD}.style.visibility = 'hidden', true)`);
        let face, word;
        try {
          await frame();
          face = await pixel(s.x, s.y);
          await cdp.ev(`(() => { const w = ${WORD}; w.style.cssText = window.__capCss; w.style.backgroundColor = getComputedStyle(w).color; w.style.textShadow = 'none'; return true; })()`);
          await frame();
          word = await pixel(s.x, s.y);
        } finally {
          await cdp.ev(`(${WORD}.style.cssText = window.__capCss, delete window.__capCss, true)`);
        }
        return { s, after: await cdp.ev(STATE), face, word, ratio: contrast(word, face) };
      };
      // PAUSED: the merge holds the clock and firing for 6 s of real time
      await openFight({});
      await cdp.ev(`(handle(${JSON.stringify(megaFrame({ at: await nowS(), xm: 0.3, max: 30000 }))}), true)`);
      if (!(await cdp.until(`$('fireBtn').classList.contains('off') && ${WORD}.textContent === 'PAUSED'`, 3000, 50))) throw new Error('the merge never showed PAUSED');
      const merge = await measure();
      // FIRE while destroyed, for the 10 s countdown
      await openFight({});
      const S0 = await nowS();
      await cdp.ev(`(handle(${JSON.stringify(tickFrame({ t: S0 }))}), handle(${JSON.stringify(hitFrame({ id: 1451, hits: [['AA', 150, 0, 1]] }))}), true)`);
      if (!(await cdp.until(`$('fireBtn').classList.contains('off') && document.querySelector('#wbHud').classList.contains('st-dead')`, 3000, 50))) throw new Error('never destroyed');
      const dead = await measure();
      await cdp.ev(`(handle(${JSON.stringify(respawnFrame({}))}), true)`);
      // both states in one comparison, so a failure shows each
      const px = (c) => '[' + c.map((v) => Math.round(v)).join(', ') + ']';
      const said = (m) => 'the word ' + px(m.word) + ' on the face ' + px(m.face) + ' is ' + m.ratio.toFixed(2) + ':1';
      const got = (m) => ({ cap: m.s.cap, off: m.s.off, disabled: m.s.disabled, dead: m.s.dead, filters: m.s.filters, legible: m.ratio >= FLOOR });
      const meant = (cap, isDead) => ({ cap, off: true, disabled: true, dead: isDead, filters: ['none', 'none', 'none'], legible: true });
      assert.deepEqual({ merge: got(merge), destroyed: got(dead) }, { merge: meant('PAUSED', false), destroyed: meant('FIRE', true) },
        'in the merge ' + said(merge) + '; destroyed ' + said(dead) + ' (floor ' + FLOOR + ':1)');
      // neither state ended while it was measured
      assert.deepEqual([merge.after, dead.after].map((a) => [a.cap, a.off, a.dead]), [['PAUSED', true, false], ['FIRE', true, true]]);
      console.log('    off cap: in the merge ' + said(merge) + '; destroyed ' + said(dead));
    });

    await t("c14 FIRE's band keeps its approved shadow when dimmed in a fight", async () => {
      // Approved section B (screens.html:332-334, 359): the band's shadow is the
      // inset ink ring AND the amber glow, and the reload and off looks change
      // only its opacity. H05's ":disabled" band rule (inset ring only, for
      // "not your turn") must not take the glow from the fight's dimmed states
      // (C10-N28). Same element, same size: each fight state's computed
      // box-shadow equals the enabled band's. Outside a fight the disabled
      // band keeps H05's inset-only shadow, unchanged.
      const SH = `(() => { const b = document.querySelector('#fireBtn .fb-band'); return { sh: getComputedStyle(b).boxShadow, op: getComputedStyle(b).opacity,
        cool: $('fireBtn').classList.contains('cool'), off: $('fireBtn').classList.contains('off'), disabled: $('fireBtn').disabled }; })()`;
      await openFight({});
      const ready = await cdp.ev(SH);
      await cdp.ev(`(handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: WB.now() + 60000, fuel: 4500, stun: 0 }), true)`);
      if (!(await cdp.until(`$('fireBtn').classList.contains('cool')`, 3000, 50))) throw new Error('never reloading');
      const cool = await cdp.ev(SH);
      const turn = await cdp.ev(`(() => { const g = $('game'); g.classList.remove('wbf'); try { return ${SH}; } finally { g.classList.add('wbf'); } })()`);
      await cdp.ev(`(handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: 0, fuel: 4500, stun: 0 }), true)`);
      await cdp.ev(`(handle(${JSON.stringify(megaFrame({ at: await nowS(), xm: 0.3, max: 30000 }))}), true)`);
      if (!(await cdp.until(`$('fireBtn').classList.contains('off')`, 3000, 50))) throw new Error('the merge never turned FIRE off');
      const off = await cdp.ev(SH);
      assert.deepEqual({ r: ready.disabled, c: [cool.cool, cool.disabled], o: [off.off, off.disabled] }, { r: false, c: [true, true], o: [true, true] });
      assert.ok(ready.sh.includes('rgba(255, 180, 50') && ready.sh.includes('inset'), 'the enabled band: ' + ready.sh);
      assert.deepEqual({ cool: cool.sh, off: off.sh }, { cool: ready.sh, off: ready.sh }, 'the dimmed band lost its approved shadow');
      assert.ok(turn.disabled, 'the turn-based button is disabled');
      assert.ok(turn.sh.includes('inset') && !turn.sh.includes('rgba(255, 180, 50') && !/\)\s*,/.test(turn.sh), 'outside a fight the disabled band is inset-only: ' + turn.sh);
      await cdp.ev(`(handle(${JSON.stringify(respawnFrame({}))}), true)`);
    });

    await t('c14 volley', async () => {
      await openFight({});
      const S0 = await nowS();
      const POP = `const pop = (sel) => ({ text: q(sel + ' span').textContent, op: +getComputedStyle(q(sel)).opacity });`;
      const r = await cdp.ev(FROZEN(`${POP}
        handle(${JSON.stringify(volleyFrame({ n: 4, hs: ['AA', hOf(1), hOf(2), hOf(3)], at: S0 }))});
        at(${S0}); step(16);
        const rise = q('#wbHud .volley .vx').style.transform;
        step(300);
        const v = { vt: [...document.querySelectorAll('#wbHud .volley .vt b')].map((b) => b.textContent), vs: q('#wbHud .volley .vs').textContent, op: +getComputedStyle(q('#wbHud .volley')).opacity };
        step(1500); const gone = +getComputedStyle(q('#wbHud .volley')).opacity;
        handle(${JSON.stringify(impactFrame({ id: 1501, by: 'AA', weak: true, dmg: 50, hp: 8000, max: 10000, burst: [24900, 3000, 300] }))});
        step(400); const weak = pop('#wbHud .wbpop'); step(1000);
        handle(${JSON.stringify(minionFrame({ ev: 'down', m: { id: 9, kind: 'driller', x: 20000, y: 4000 } }))});
        step(400); const down = pop('#wbHud .wbpop'); step(1000);
        return { rise, v, gone, weak, down };`));
      assert.deepEqual(r.v, { vt: Array(6).fill('VOLLEY x4'), vs: 'WEAK SPOT +25% EACH', op: 1 });
      assert.ok(/rotateX\((\d[\d.]*)deg\)/.test(r.rise) && Number(/rotateX\(([\d.]+)deg\)/.exec(r.rise)[1]) > 45, 'VOLLEY does not swing up out of the floor: ' + r.rise);
      assert.equal(r.gone, 0);
      assert.deepEqual(r.weak, { text: 'WEAK SPOT', op: 1 });
      assert.deepEqual(r.down, { text: 'DRILLER DOWN', op: 1 });
      // reduced motion: VOLLEY fades in where it stands
      await motion(true);
      try {
        const S1 = await nowS();
        const c = await cdp.ev(FROZEN(`
          handle(${JSON.stringify(volleyFrame({ n: 3, at: S1 }))});
          const out = []; at(${S1}); for (let i = 0; i < 6; i++) { step(60); out.push({ tf: q('#wbHud .volley .vx').style.transform, op: +getComputedStyle(q('#wbHud .volley')).opacity }); }
          step(1700); return out;`));
        assert.ok(c.every((x) => x.tf === ''), 'VOLLEY moved under reduced motion');
        assert.ok(c[0].op > 0 && c[0].op < 1 && c[c.length - 1].op === 1, 'VOLLEY did not fade in: ' + c.map((x) => x.op).join(', '));
      } finally { await motion(false); }
    });

    await t('c14 fuel drains and refills', async () => {
      // lane 6 (x 17,700): 5,220 units of the band to its right
      await openFight({ youLane: 6 });
      const r = await cdp.ev(FROZEN(`at(WB.now());
        const w = () => parseFloat($('fuelBar').style.width);
        const full = w();
        WB.gesture('drive', { d: 1 });
        for (let i = 0; i < 60; i++) step(1000 / 60);
        const driven = w();
        WB.gesture('drive', { d: 0 });
        step(800); const waited = w();
        step(500); const half = w();
        step(500); const one = w();
        return { full, driven, waited, half, one };`));
      const drop = (100 * 1333) / 4500;
      assert.equal(r.full, 100);
      assert.ok(near(r.full - r.driven, drop, 2), 'a 1 s drive took ' + (r.full - r.driven).toFixed(2) + '% of the bar, not ' + drop.toFixed(2) + '%');
      assert.ok(near(r.waited, r.driven, 0.05), 'the bar refilled before 0.8 s: ' + r.driven + ' -> ' + r.waited);
      assert.ok(near(r.half - r.waited, 10, 0.1) && near(r.one - r.waited, 20, 0.1), 'not 900 a second: ' + [r.waited, r.half, r.one].join(' -> '));
    });

    await t('c14 a phase change flashes its tick once, amber', async () => {
      const AMBER = 'rgb(255, 201, 74)', REST = 'rgba(234, 240, 255, 0.85)';
      // the ticks' colours each animation frame for 1.6 s, on the real clock (the flash is CSS)
      const SAMPLE = `new Promise((res) => { const a = document.querySelector('#wbHud .t66'), b = document.querySelector('#wbHud .t33'), out = [], t0 = performance.now();
        const loop = () => { out.push({ a: getComputedStyle(a).backgroundColor, b: getComputedStyle(b).backgroundColor, ta: getComputedStyle(a).transform, tb: getComputedStyle(b).transform });
          if (performance.now() - t0 < 1600) requestAnimationFrame(loop); else res(out); };
        requestAnimationFrame(loop); })`;
      const check = (s, key, other, label) => {
        assert.ok(s.length >= 20, label + ': only ' + s.length + ' frames sampled');
        assert.ok(!s.some((x) => x[key] === 'rgb(255, 255, 255)' || x[other] === 'rgb(255, 255, 255)'), label + ': a tick went white');
        assert.ok(s.every((x) => Math.min(...rgb(x[key]).slice(0, 3)) < 250), label + ': a tick went near white');
        let runs = 0;
        for (let i = 0; i < s.length; i++) if (s[i][key] === AMBER && (i === 0 || s[i - 1][key] !== AMBER)) runs++;
        assert.equal(runs, 1, label + ': the tick went amber ' + runs + ' times');
        assert.equal(s[s.length - 1][key], REST, label + ': the tick did not come back');
        assert.ok(s.every((x) => x[other] === REST), label + ': the other tick changed');
      };
      await openFight({});
      await cdp.ev(`(handle(${JSON.stringify(phaseFrame({ phase: 2, at: SERVER0 + 1000 }))}), true)`);
      const s2 = await cdp.ev(SAMPLE);
      check(s2, 'a', 'b', 'phase 2');
      assert.ok(s2.some((x) => x.ta !== 'none'), 'the 66% tick did not glow');
      // reduced motion: a plain fade, the tick never grows
      await motion(true);
      try {
        if (!(await cdp.until(`document.querySelector('#wbHud').classList.contains('calm')`, 3000))) throw new Error('the HUD never went calm');
        await cdp.ev(`(handle(${JSON.stringify(phaseFrame({ phase: 3, at: SERVER0 + 2000 }))}), true)`);
        const s3 = await cdp.ev(SAMPLE);
        check(s3, 'b', 'a', 'phase 3, reduced motion');
        assert.ok(s3.every((x) => x.tb === 'none'), 'the 33% tick moved under reduced motion');
      } finally { await motion(false); }
    });

    await t('c14 the first-time card shows once', async () => {
      await cdp.ev(`(localStorage.removeItem('cc_wb_seen'), window.__tx.length = 0, true)`);
      await openFight({});
      const a = await cdp.ev(`(() => { const k = document.querySelector('#wbHud .wbft .card').getBoundingClientRect();
        return { shown: !document.querySelector('#wbHud .wbft').hidden, lines: [...document.querySelectorAll('#wbHud .wbft .ftl')].map((e) => e.textContent),
          seen: localStorage.getItem('cc_wb_seen'), x: k.left + k.width / 2, y: k.top + k.height / 2 }; })()`);
      assert.deepEqual({ shown: a.shown, lines: a.lines, seen: a.seen }, { shown: true, lines: CARD, seen: null });
      // a tap on the card, as a finger makes it
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: a.x, y: a.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
      if (!(await cdp.until(`document.querySelector('#wbHud .wbft').hidden`, 3000))) throw new Error('the tap did not close the card');
      const b = await cdp.ev(`({ seen: localStorage.getItem('cc_wb_seen'), active: wbActive(), sent: window.__tx.filter((m) => m.op === 'fire' || m.op === 'aim').length })`);
      assert.deepEqual(b, { seen: '1', active: true, sent: 0 });
      await openFight({});
      assert.equal(await cdp.ev(`document.querySelector('#wbHud .wbft').hidden`), true, 'the card showed in the next fight');
    });

    await t('c14 legible at both views', async () => {
      // Every HUD text (and the reload's seconds on FIRE) at least 12 px; every body text at
      // least 7:1 against what is behind it: the HUD's own layers from #wbHud
      // down, over a white battlefield (the brightest the canvas can show), a
      // gradient counted as its lightest stop. Nothing clipped by the stage;
      // the card fits without scrolling; the boss bar keeps its parts in it.
      await cdp.ev(`window.__legible = () => {
        const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
        const cols = (s) => (String(s).match(/rgba?\\([^)]*\\)/g) || []).map((x) => { const n = x.match(/-?[\\d.]+/g).map(Number); return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; });
        const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
        const hud = document.getElementById('wbHud'), st = document.getElementById('stage').getBoundingClientRect();
        const backdrop = (el) => {
          const chain = []; for (let e = el; e && e !== hud.parentNode; e = e.parentElement) chain.unshift(e);
          let bg = [255, 255, 255];
          for (const e of chain) {
            const cs = getComputedStyle(e), c = cols(cs.backgroundColor)[0];
            if (c && c[3] > 0) bg = over(c, bg);
            const stops = cols(cs.backgroundImage);
            if (stops.length) { const under = bg; bg = stops.map((s) => over(s, under)).reduce((p, q) => (lum(q) > lum(p) ? q : p)); }
          }
          return bg;
        };
        const ratio = (el) => { const bg = backdrop(el), fg = over(cols(getComputedStyle(el).color)[0], bg), a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
        const shown = (e) => e.offsetWidth > 0 && e.offsetHeight > 0 && getComputedStyle(e).visibility !== 'hidden';
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // a text under a later overlay of the stage that paints over it (the destroyed scrim): its contrast would be that overlay's, not its own
        const stg = hud.querySelector('.stg'), zi = (e) => parseInt(getComputedStyle(e).zIndex, 10) || 0;
        const covered = (el) => { let top = el; while (top.parentElement !== stg) top = top.parentElement; const k = el.getBoundingClientRect();
          for (let n = top.nextElementSibling; n; n = n.nextElementSibling) { const cs = getComputedStyle(n);
            if (shown(n) && (cols(cs.backgroundColor).some((c) => c[3] > 0) || cs.backgroundImage !== 'none') && hit(k, n.getBoundingClientRect()) && zi(n) >= zi(top)) return true; }
          return false; };
        const name = (e) => (e.getAttribute('class') || e.tagName) + ' "' + e.textContent.trim().slice(0, 30) + '"';
        const texts = [...hud.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
        const fire = document.getElementById('fireBtn'), cap = fire.querySelector('.fb-label');
        const bar = hud.querySelector('.whud'), br = bar.getBoundingClientRect(), card = hud.querySelector('.wbft .card');
        return {
          view: [view.cssW, view.cssH],
          // the reload's seconds on FIRE's cap (the HUD's; the word FIRE is the H05 button's own)
          cap: fire.classList.contains('cool') ? parseFloat(getComputedStyle(cap).fontSize) : null,
          small: texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => name(e) + ' ' + getComputedStyle(e).fontSize),
          clipped: texts.filter((e) => hud.contains(e) && shown(e)).filter((e) => { const k = e.getBoundingClientRect(); return k.left < st.left - 0.5 || k.right > st.right + 0.5 || k.top < st.top - 0.5 || k.bottom > st.bottom + 0.5; }).map(name),
          body: ['.wbft .ftl', '.respawn .s', '.merge .s', '.wbn-t'].flatMap((s) => [...hud.querySelectorAll(s)].filter(shown).map((e) => ({ s, ratio: ratio(e), covered: covered(e) }))),
          bar: [...bar.children].every((c) => { const k = c.getBoundingClientRect(); return k.left >= br.left - 0.5 && k.right <= br.right + 0.5; }),
          card: !shown(card) || card.scrollHeight <= card.clientHeight + 1,
          // the panels never cover each other (the first-time card is a sheet over all of it)
          overlap: (() => { const ks = [...hud.querySelectorAll('.wbk, .respawn .card, .merge .band')].filter((e) => !e.classList.contains('wbft') && !e.hidden && shown(e)).map((e) => [e.getAttribute('class'), e.getBoundingClientRect()]), out = [];
            for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) if (hit(ks[i][1], ks[j][1])) out.push(ks[i][0] + ' / ' + ks[j][0]);
            return out; })(),
        };
      }, true`);
      const views = [];
      try {
        for (const [w, wantH] of [[874, null], [750, 238]]) {
          let h = 402;
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
          if (!(await cdp.until(`innerWidth === ${w} && view.cssW === ${w}`, 5000))) throw new Error('the page never took ' + w + ' wide');
          if (wantH !== null) {
            // the page height that leaves a view wantH high with the dock open
            h = Math.round(402 - (await cdp.ev('view.cssH')) + wantH);
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
            if (!(await cdp.until(`innerHeight === ${h} && Math.abs(view.cssH - ${wantH}) < 1`, 5000))) throw new Error('no ' + w + ' x ' + wantH + ' view: ' + (await cdp.ev('[view.cssW, view.cssH]')));
          }
          const got = [];
          // the widest bar the fights have (the longest level word, the longest mega name), the card shown
          await cdp.ev(`(localStorage.removeItem('cc_wb_seen'), true)`);
          await openFight({ lv: 5, arenaId: 'citadel', bossId: 'stormwing', n: 50 });
          got.push(['card, FIRE reloading', await cdp.ev(FROZEN(`handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: WB.now() + 2400, fuel: 4500, stun: 0 });
            at(WB.now()); const g = __legible(); handle({ type: 'wb', op: 'you', ammo: ${JSON.stringify(AMMO)}, cdUntil: 0, fuel: 4500, stun: 0 }); at(WB.now()); return g;`))]);
          await cdp.ev(`(document.querySelector('#wbHud .wbft').click(), true)`);
          // the restart notice, then destroyed
          const S0 = await nowS();
          await cdp.ev(`(handle({ type: 'wb', op: 'resumeIn', ms: 61000 }), true)`);
          got.push(['notice + destroyed', await cdp.ev(FROZEN(`handle(${JSON.stringify(tickFrame({ t: S0 }))}); handle(${JSON.stringify(hitFrame({ id: 1601, hits: [['AA', 150, 0, 1]] }))});
            at(${S0 + 10}); return __legible();`))]);
          // the merge, before and after the parts fuse, while still destroyed
          got.push(['merge while destroyed', await cdp.ev(FROZEN(`handle(${JSON.stringify(megaFrame({ at: S0 + 100, xm: 0.3, max: 30000 }))});
            at(${S0 + 1100}); const a = __legible(); at(${S0 + 4800}); const b = __legible();
            return { ...b, small: [...a.small, ...b.small], clipped: [...a.clipped, ...b.clipped], body: [...a.body, ...b.body], overlap: [...a.overlap, ...b.overlap], bar: a.bar && b.bar };`))]);
          views.push({ w, h, got });
        }
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
        await cdp.until('innerWidth === 874 && innerHeight === 402', 5000);
      }
      for (const { w, h, got } of views) {
        const seen = new Set();
        for (const [state, g] of got) {
          const at = w + ' x ' + h + ' page (view ' + g.view.map((v) => Math.round(v)).join(' x ') + '), ' + state;
          assert.deepEqual(g.small, [], 'text under 12 px at ' + at);
          assert.deepEqual(g.clipped, [], 'text clipped at ' + at);
          assert.ok(g.bar, 'the boss bar overflows at ' + at);
          assert.ok(g.card, 'the card scrolls at ' + at);
          assert.deepEqual(g.overlap, [], 'HUD parts cover each other at ' + at);
          if (g.cap !== null) assert.ok(g.cap >= 12, 'the reload number is ' + g.cap + ' px at ' + at);
          for (const b of g.body) { seen.add(b.s); assert.ok(b.ratio >= 7, b.s + ' contrast ' + b.ratio.toFixed(2) + ':1 at ' + at); assert.equal(b.covered, false, b.s + ' is under an overlay at ' + at); }
        }
        assert.deepEqual([...seen].sort(), ['.merge .s', '.respawn .s', '.wbft .ftl', '.wbn-t'], 'body text not measured at ' + w + ' x ' + h);
        assert.ok(got[0][1].cap !== null, 'FIRE was not reloading for the cap check at ' + w + ' x ' + h);
      }
      assert.ok(Math.abs(views[1].got[0][1].view[1] - 238) < 1 && views[1].got[0][1].view[0] === 750, 'the small view is ' + views[1].got[0][1].view);
    });

    await t('c14 the turn-based HUD stands down in a fight', async () => {
      await openFight({});
      // golf's buttons and the coach card as a leaked golf match or a first battle would show them
      const SHOW = `(document.body.classList.add('golf'), $('coach').classList.remove('hidden'), true)`;
      const LOOK = `({ wbf: $('game').classList.contains('wbf'), cards: getComputedStyle($('hud-top')).display, golf: getComputedStyle($('golfCardBtn')).display,
        coach: getComputedStyle($('coach')).display, cam: getComputedStyle($('camBtn')).display, meta: getComputedStyle($('metaBtn')).display,
        hud: !!document.getElementById('wbHud'), ring: !!document.querySelector('#fireBtn svg.cdr'), fuel: $('fuelBar').style.width,
        state: ['cool', 'off', 'ready'].filter((k) => $('fireBtn').classList.contains(k)) })`;
      try {
        const { fuel, state, ...a } = await cdp.ev(`(${SHOW}, ${LOOK})`);
        void fuel; void state;
        assert.deepEqual(a, { wbf: true, cards: 'none', golf: 'none', coach: 'none', cam: 'none', meta: 'none', hud: true, ring: true });
        // out of the fight it all comes back, and nothing of the fight's is left behind
        await cdp.ev(`(handle({ type: 'wb', op: 'moved' }), true)`);
        const b = await cdp.ev(LOOK);
        assert.deepEqual({ wbf: b.wbf, hud: b.hud, ring: b.ring, fuel: b.fuel, state: b.state }, { wbf: false, hud: false, ring: false, fuel: fuel0, state: [] });
        for (const k of ['cards', 'golf', 'coach']) assert.notEqual(b[k], 'none', k + ' stayed hidden after the fight');
      } finally {
        await cdp.ev(`(document.body.classList.remove('golf'), $('coach').classList.add('hidden'), true)`);
      }
    });

    await t('c14 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c15: the cinema (the end's replay, finale and card; the merge's fizzles) ----
// WHY c15 EXISTS. The end of a fight is drawn from the fight's clock, not from
// the turn-based killcam: every player must see the replay, the finale and the
// score card at the same server times, a tap must skip only for the player who
// taps, the final blow's firer must be named (or hidden when blocked), and
// reduced motion must get a still card and no flash or shake. A shell still in
// flight at the merge must go out in a puff, never land on the mega form.
if (want('c15')) {
  const srv = await startServer();
  const cdp = await openChrome();
  let EV = 500;
  const openFight = async (o = {}) => {
    const snap = snapFrame({ ...o, ev: ++EV });
    await cdp.ev(`(handle(${JSON.stringify(snap)}), true)`);
    if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev} && WB.peek().drawnAt !== null`, 30000, 150))) throw new Error('fight ' + snap.ev + ' never drew a frame');
    return snap;
  };
  // the clock frozen for body: at(S) draws a frame at server time S (one synchronous run, so
  // app.js's own frames never interleave with the frames under test)
  const FROZEN = (body) => `(() => {
    let T = performance.now();
    performance.now = () => T;
    const at = (S) => { T += S - WB.now(); WB.frame(0.016, T); return T; };
    const q = (s) => document.querySelector(s);
    const X = WB_HOST.ctx, ft = X.fillText, texts = [];
    X.fillText = function (s, ...a) { texts.push(String(s)); return ft.call(this, s, ...a); };
    try { ${body} } finally { delete performance.now; X.fillText = ft; }
  })()`;
  const motion = async (reduced) => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    if (!(await cdp.until(`MOTION_OK === ${!reduced}`, 5000))) throw new Error('MOTION_OK did not follow the media query');
  };
  // The final blow as the server sends it (fb): the shot's inputs and its end where the
  // page's own flight of it ends (the same modules buildReplay flies it with), so the
  // replay's shell lands where the server says.
  const FB = `(async (o) => {
    const [SS, GC, BS, HV, ST] = await Promise.all(['/wb/shot-state.js', '/game-core.js', '/wb/boss-script.js', '/wb/hit-volumes.js', '/wb/wb-state.js'].map((u) => import(u)));
    const f = WB.peek().f, sc = f.boss.script, x = o.x, y = f.world.h[Math.round(x)];
    // the first aim (in a fixed order) whose shell bursts on the boss after over a second of flight,
    // so the replay has its whole lead to run
    let shot = null, q = null;
    search: for (let a = 300; a <= 750; a += 25) for (let p = 30; p <= 95; p += 5) {
      shot = { w: 'cannon', a, p, f: 1, x, y, t0: o.t0 };
      const st = SS.shotState({ arenaId: f.world.arenaId, terrain: f.world.h.slice(), guard: f.world.guard, script: { bossId: f.bossId, s: sc, poseAt: BS.poseAt, weakSpotAt: BS.weakSpotAt, HIT: HV.HIT },
        minions: (t) => ST.minionsAt(f, t), firer: { x, y, facing: 1 }, t0: o.t0, wells: SS.wellsAt(sc.records.attacks, o.t0) });
      q = GC.simulateShot(st, { by: 0, weapon: 'cannon', angle: a / 10, power: p, dir: 1 }).projectiles[0];
      if (q.end === 'burst' && q.path.length > 120) break search;
      q = null;
    }
    if (!q) return { n: 0 };
    const i = q.path.length - 1;
    return { fb: { h: o.h, name: o.name, shot, ends: [[q.path[i][0], q.path[i][1], i, 'burst']] }, arrive: o.t0 + ((q.delay || 0) + i) * 1000 / ${PLAYBACK_HZ}, n: q.path.length, end: q.path[i] };
  })`;
  const J = (v) => JSON.stringify(v);
  // a fight, its final blow by Ace (AB) and the end frame E ms after the shell arrived
  const ending = async (o = {}) => {
    const snap = await openFight(o.snap || {});
    // fired from well out on the left, so the shell flies the length of the arena to the boss
    const r = await cdp.ev(`${FB}(${J({ h: hOf(1), name: 'Ace', x: 14000, t0: SERVER0 + 3000 })})`);
    if (!(r.n > 120)) throw new Error('no aim bursts the final blow on the boss after over a second of flight');
    const E = Math.ceil(r.arrive) + 40;
    return { snap, fb: r.fb, E, n: r.n, end: endFrame({ kind: 'defeat', at: E, fb: r.fb }) };
  };

  try {
    // Arena detail pinned to High, set as a player sets it (as c13 does): under
    // Auto a slow frame on a loaded machine steps the fight down mid-test
    // (task C22), which changes the DPR and the cinema's fractions under these
    // cases (final review FR-36).
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: `try { localStorage.setItem('cc_wb_seen', '1'); localStorage.setItem('cc_wb_detail', 'high'); } catch {}` });
    await stubSocket(cdp);
    await motion(false);

    await t('c15 the beats', async () => {
      const { E, end } = await ending();
      const r = await cdp.ev(FROZEN(`let cards = 0; WB.cinema.card = () => { cards++; };
        try {
          handle(${J(end)});
          const look = (S) => { at(S); const c = WB.peek().cine; return { kind: c.kind, k: c.k, card: c.card, hud: q('#wbHud .whud').hidden, stg: q('#wbHud .stg').hidden }; };
          const out = { before: look(${E} - 100), replay: look(${E} + 500), finale: look(${E} + 3100), last: look(${E} + 6990), card: look(${E} + 7000) };
          look(${E} + 7100); look(${E} + 7500);
          out.cards = cards; return out;
        } finally { WB.cinema.card = null; }`));
      assert.deepEqual({ kind: r.before.kind, card: r.before.card, hud: r.before.hud, stg: r.before.stg }, { kind: null, card: false, hud: false, stg: false }, 'before the end');
      assert.deepEqual({ kind: r.replay.kind, card: r.replay.card, hud: r.replay.hud, stg: r.replay.stg }, { kind: 'replay', card: false, hud: true, stg: true }, 'at end.at + 500');
      assert.equal(r.finale.kind, 'finale', 'at end.at + 3100');
      assert.ok(Math.abs(r.finale.k - 0.025) < 1e-9, 'the finale\'s k at end.at + 3100 is ' + r.finale.k);
      assert.deepEqual({ kind: r.last.kind, card: r.last.card }, { kind: 'finale', card: false }, 'at end.at + 6990');
      assert.deepEqual({ kind: r.card.kind, card: r.card.card, hud: r.card.hud }, { kind: null, card: true, hud: true }, 'at end.at + 7000');
      assert.equal(r.cards, 1, 'the score card\'s hook ran ' + r.cards + ' times');
    });

    await t('c15 the killcam sound at the replay, the boom at the finale\'s 2.8 s', async () => {
      const { E, end } = await ending();
      const r = await cdp.ev(FROZEN(`const keep = { boom: Audio.boom, killcam: Audio.killcam }, kc = [], bm = [];
        Audio.killcam = () => { kc.push(WB.now()); }; Audio.boom = (...a) => { bm.push([WB.now(), ...a]); };
        try {
          handle(${J(end)}); let fs = null;
          for (let ms = 0; ms <= 7200; ms += 16) { at(${E} + ms); const c = WB.peek().cine; if (fs === null && c.kind === 'finale') fs = c.at; }
          return { kc, bm, fs };
        } finally { Audio.boom = keep.boom; Audio.killcam = keep.killcam; }`));
      assert.equal(r.kc.length, 1, 'killcam sounds: ' + r.kc.length);
      assert.ok(r.kc[0] - E >= 0 && r.kc[0] - E < 20, 'the killcam sound at end.at + ' + (r.kc[0] - E));
      assert.equal(r.bm.length, 1, 'booms: ' + r.bm.length);
      assert.ok(Math.abs(r.bm[0][0] - r.fs - 2800) <= 20, 'the boom at the finale\'s ' + (r.bm[0][0] - r.fs) + ' ms');
      assert.deepEqual(r.bm[0].slice(1), [1400, 1], 'the boom\'s radius and volume');
    });

    await t('c15 the replay follows the final shell and names its firer', async () => {
      const { E, end, n } = await ending();
      const r = await cdp.ev(FROZEN(`window.__wbPerf = true;
        try {
          handle(${J(end)});
          const cv = canvas.getBoundingClientRect(), vw = cv.width, vh = cv.height, shells = [], labels = new Set(), kinds = new Set();
          let trip = null;
          for (let ms = 0; ms < 2990; ms += 33) {
            texts.length = 0; at(${E} + ms);
            const c = window.__wbCine; kinds.add(c.kind);
            if (!trip) trip = WB.peek().cine.trip;
            if (c.shell) shells.push([ms, c.shell.x / vw, c.shell.y / vh]);
            for (const s of texts) if (s.startsWith('FINAL BLOW')) labels.add(s);
          }
          return { shells, labels: [...labels], kinds: [...kinds], trip, replay: WB.peek().cine.replay };
        } finally { window.__wbPerf = false; }`));
      console.log(`    c15 replay: ${r.shells.length} frames with the shell in flight (of ${n} points flown, ${r.replay && r.replay.impactIndex - r.replay.startIndex} replayed, bursting at ${J(r.replay && r.replay.impact)}), labels ${J(r.labels)}`);
      assert.deepEqual(r.kinds, ['replay']);
      assert.deepEqual({ kind: r.trip.kind, ms: r.trip.ms, of: r.trip.of }, { kind: 'fade', ms: 300, of: 'replay' }, 'the trip into the replay');
      assert.deepEqual(r.labels, ['FINAL BLOW \u00b7 Ace']);
      assert.ok(r.shells.length >= 20, 'the shell was drawn in only ' + r.shells.length + ' frames');
      for (const [ms, x, y] of r.shells) assert.ok(x >= 1 / 3 && x <= 2 / 3 && y >= 1 / 3 && y <= 2 / 3, `at +${ms} ms the shell is at ${x.toFixed(3)}, ${y.toFixed(3)} of the view`);

      // you have blocked its firer: the bar names nobody
      const b = await ending();
      const r2 = await cdp.ev(FROZEN(`handle(${J(b.end)}); handle(${J(endYouFrame({ blocked: [hOf(1)] }))});
        const out = new Set(); for (let ms = 400; ms < 1400; ms += 100) { texts.length = 0; at(${b.E} + ms); for (const s of texts) if (s.startsWith('FINAL BLOW')) out.add(s); }
        return [...out];`));
      assert.deepEqual(r2, ['FINAL BLOW \u00b7 Blocked player']);

      // a tap starts the finale, for you alone
      const c = await ending();
      const r3 = await cdp.ev(FROZEN(`handle(${J(c.end)}); at(${c.E} + 1000);
        const cv = canvas.getBoundingClientRect(), x = cv.left + cv.width / 2, y = cv.top + cv.height / 2;
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 41, clientX: x, clientY: y, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 41, clientX: x, clientY: y, bubbles: true }));
        const skip = WB.peek().cine.skip; at(${c.E} + 1100); const a = WB.peek().cine;
        // and a tap in the finale brings the score card
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 42, clientX: x, clientY: y, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 42, clientX: x, clientY: y, bubbles: true }));
        at(${c.E} + 1200); const b = WB.peek().cine;
        return { skip, a: { kind: a.kind, k: a.k, at: a.at }, b: { kind: b.kind, card: b.card }, sent: window.__tx.filter((m) => m.type === 'wb' && m.op !== 'ping' && m.op !== 'aim').length };`));
      assert.ok(Math.abs(r3.skip.finaleAt - (c.E + 1000)) < 1e-6, 'the tap\'s skip at ' + r3.skip.finaleAt);
      assert.equal(r3.a.kind, 'finale', 'after the tap');
      assert.ok(Math.abs(r3.a.at - (c.E + 1000)) < 1e-6 && Math.abs(r3.a.k - 0.025) < 1e-9, 'the finale starts at the tap: ' + J(r3.a));
      assert.deepEqual(r3.b, { kind: null, card: true }, 'a tap in the finale');
      assert.equal(r3.sent, 0, 'a tap sent the server something');
    });

    await t('c15 reduced motion: a still card, then the finale, with no shake or flash', async () => {
      await motion(true);
      try {
        const { E, end } = await ending();
        const r = await cdp.ev(FROZEN(`window.__wbPerf = true; S.flash = 0;
          try {
            at(${E} - 50); const c0 = { ...WB.peek().cam };
            handle(${J(end)});
            const frames = [], flashes = [];
            for (let ms = 0; ms <= 7000; ms += 50) {
              texts.length = 0; at(${E} + ms);
              const c = WB.peek().cine, cam = WB.peek().cam, w = window.__wbCine;
              frames.push({ ms, kind: c.kind, card: c.card, still: w ? w.still : null, labels: texts.filter((s) => s.startsWith('FINAL BLOW')), cam: [cam.cx, cam.cy, cam.z], shake: w ? w.shake : null, flashAt: w ? w.flashAt : null });
              if (S.flash > 0) flashes.push(ms);
            }
            return { c0: [c0.cx, c0.cy, c0.z], frames, flashes, trip: WB.peek().cine.trip };
          } finally { window.__wbPerf = false; }`));
        for (const f of r.frames) {
          if (f.ms < 2000) assert.deepEqual({ kind: f.kind, still: f.still, labels: f.labels }, { kind: 'replay', still: true, labels: ['FINAL BLOW \u00b7 Ace'] }, 'at +' + f.ms + ' ms');
          else if (f.ms < 6000) assert.equal(f.kind, 'finale', 'at +' + f.ms + ' ms');
          else assert.equal(f.card, true, 'at +' + f.ms + ' ms');
          assert.equal(f.shake, 0, 'a shake at +' + f.ms + ' ms');
          assert.equal(f.flashAt, null, 'the finale flashed at +' + f.ms + ' ms');
        }
        assert.deepEqual(r.flashes, [], 'host.flash was called');
        assert.equal(r.trip.kind, 'cut', 'the trip to the boss');
        // a cut: the camera is where it goes on the first frame, and never moves after it
        assert.notDeepEqual(r.frames[0].cam, r.c0, 'the camera never left your tank');
        for (const f of r.frames) assert.deepEqual(f.cam, r.frames[0].cam, 'the camera moved at +' + f.ms + ' ms');
      } finally { await motion(false); }
    });

    await t('c15 shells fizzle at the merge', async () => {
      await openFight({ hpFrac: 0.4 });
      const shot = (id, h) => shotFrame({ id, h, t0: SERVER0 + 4000, x: 15000 + id * 300, y: 4000, ends: [[24900, 3000, 400, 'burst']] });
      const fz = (id, h) => impactFrame({ id, k: 0, by: h, dmg: 0, hp: 4000, max: 10000, fz: true });
      const r = await cdp.ev(FROZEN(`
        handle(${J(shot(1, hOf(1)))}); handle(${J(shot(2, hOf(2)))});
        at(${SERVER0 + 5000});
        const before = WB.peek().shells.at(${SERVER0 + 5000}).map((s) => s.id), p0 = S.particles.length, r0 = S.rings.length;
        // the server's merge: a fizzle for each shell in flight, then the mega frame
        handle(${J(fz(1, hOf(1)))}); handle(${J(fz(2, hOf(2)))}); handle(${J(megaFrame({ at: SERVER0 + 5000, xm: 0.4, max: 30000 }))});
        at(${SERVER0 + 5050});
        const after = WB.peek().shells.at(${SERVER0 + 5050}).length, puffs = WB.peek().cine.puffs;
        at(${SERVER0 + 6000});
        return { before, after, puffs, p: S.particles.length - p0, rings: S.rings.length - r0, craters: WB.peek().f.craters.length };`));
      assert.deepEqual(r.before, [2, 1], 'the shells in flight before the merge');
      assert.equal(r.after, 0, 'shells left in flight after the merge');
      assert.equal(r.puffs.length, 2, 'puffs');
      for (const p of r.puffs) assert.ok(Math.abs(p.at - (SERVER0 + 5000)) < 1e-6 && Number.isFinite(p.x) && Number.isFinite(p.y), 'a puff ' + J(p));
      assert.deepEqual({ p: r.p, rings: r.rings, craters: r.craters }, { p: 0, rings: 0, craters: 0 }, 'a blast ran for a fizzle');

      // a shell the client still flies when the mega frame comes goes out the same way
      await openFight({ hpFrac: 0.4 });
      const r2 = await cdp.ev(FROZEN(`
        handle(${J(shot(3, hOf(3)))}); handle(${J(shot(4, hOf(4)))});
        at(${SERVER0 + 5000}); const before = WB.peek().shells.at(${SERVER0 + 5000}).length, p0 = S.particles.length;
        handle(${J(megaFrame({ at: SERVER0 + 5000, xm: 0.4, max: 30000 }))});
        at(${SERVER0 + 5050});
        return { before, after: WB.peek().shells.at(${SERVER0 + 5050}).length, puffs: WB.peek().cine.puffs.length, p: S.particles.length - p0 };`));
      assert.deepEqual(r2, { before: 2, after: 0, puffs: 2, p: 0 });
    });

    await t('c15 ran at Arena detail High', async () => {
      assert.deepEqual(await cdp.ev(`({ choice: localStorage.getItem('cc_wb_detail'), level: WB.peek() ? WB.peek().level : null })`), { choice: 'high', level: 2 });
    });
    await t('c15 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c16: the score card, and Report or Block by tapping a name ----
// WHY c16 EXISTS. The score card is the end of every fight (spec 2.12): your
// numbers and every player's, in the approved words, from the server's end
// frames (end, endYou) and nothing the client counted. Three things a
// screenshot would never show are pinned here: a name on the card is a
// stranger's, so a tap opens the Friends screen's Report / Block sheet
// addressed by the card's own handle (wb: {ev, arena, h}), and Block is never
// offered for a player with no account; your own row stays in sight when the
// list scrolls; and an end that lands over another layer (the destroyed
// countdown, the Leave question, two fingers on the glass, the first-time
// card) hands the screen to the cinema and the card without sending a leave.
if (want('c16')) {
  const srv = await startServer();
  const cdp = await openChrome();
  let EV = 600;
  const J = (v) => JSON.stringify(v);
  const openFight = async (o = {}) => {
    const snap = snapFrame({ ...o, ev: ++EV });
    await cdp.ev(`(handle(${J(snap)}), true)`);
    if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev} && WB.peek().drawnAt !== null`, 30000, 150))) throw new Error('fight ' + snap.ev + ' never drew a frame');
    return snap;
  };
  // the clock frozen for body: at(S) draws a frame at server time S (c15's)
  const FROZEN = (body) => `(() => {
    let T = performance.now();
    performance.now = () => T;
    const at = (S) => { T += S - WB.now(); WB.frame(0.016, T); return T; };
    try { ${body} } finally { delete performance.now; }
  })()`;
  // A card's rows as the server sends them, [h, name, damage, shareBp, rank, noacct]:
  // n players ranked by damage, you (AA) at rank `me` with `bp` basis points of a
  // 226,000 health bar, every other player a handle of their own.
  const TOTAL = 226000;
  const rowsOf = ({ n = 23, me = 7, bp = 140, noacct = [], names = {} } = {}) => {
    const rows = [];
    for (let r = 1; r <= n; r++) {
      const h = r === me ? hOf(0) : hOf(r);
      const s = r === me ? bp : r < me ? bp + (me - r) * 60 : Math.max(1, Math.round(bp * (n - r + 1) / (n - me + 1)));
      rows.push([h, r in names ? names[r] : 'Player ' + h, Math.round(s / 10000 * TOTAL), s, r, noacct.includes(r) ? 1 : 0]);
    }
    return rows;
  };
  // The card on screen now: the end dated so that its card is due on the next
  // frame (the beats before it are c15's), endYou behind it, and the next
  // boss nextIn ms from now.
  const cardUp = async ({ snap = {}, end, you = null, nextIn = null } = {}) => {
    const s = await openFight(snap);
    await cdp.ev(`(() => { const e = ${J(end)}; e.at = WB.now() - 7100; ${nextIn === null ? '' : `e.card.nextAt = WB.now() + ${nextIn};`}
      handle(e); ${you ? `handle(${J(you)});` : ''} return true; })()`);
    if (!(await cdp.until(`!!document.querySelector('.wbc .sc')`, 5000, 50))) throw new Error('the score card never came up');
    return s;
  };
  const TXT = `const T = (e) => (e ? e.textContent.replace(/\\s+/g, ' ').trim() : null), q = (s) => document.querySelector('.wbc ' + s), qa = (s) => [...document.querySelectorAll('.wbc ' + s)];`;
  const MENU = `(() => { const m = $('pmenu'); return m && !m.hidden ? { head: m.querySelector('.pmh').textContent, items: [...m.querySelectorAll('.pmi')].map((b) => b.textContent), notes: [...m.querySelectorAll('.pmn')].map((p) => p.textContent) } : null; })()`;
  const row = (h) => `document.querySelector('.wbc .list .prow[data-h="${h}"]')`;
  const defeat = (o = {}) => endFrame({ kind: 'defeat', rows: rowsOf(o), players: o.n || 23, bossPct: 0, secs: 401 });

  try {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: `try { localStorage.setItem('cc_wb_seen', '1'); localStorage.removeItem('cc_resume'); } catch {}` });
    await stubSocket(cdp);

    await t('c16 a defeat', async () => {
      const { ordinal, sharePct } = await import('../public/wb/wb-card.js');
      assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th', '112th']);
      // one decimal, and a share under 1% never reads 1.0%
      assert.deepEqual([140, 60, 95, 99, 100, 5, 0, 1234].map(sharePct), ['1.4', '0.6', '0.9', '0.9', '1.0', '0.1', '0.0', '12.3']);
      const you = endYouFrame({ rank: 7, of: 23, dmg: 3164, shareBp: 140, credit: true, secs: 398, weak: 9, volleys: 4, minions: 2, deaths: 1, streak: 5, bestStreak: 9 });
      await cardUp({ end: defeat(), you });
      const look = `(() => { ${TXT}
        const tiles = {}; for (const e of qa('.tile')) tiles[T(e.querySelector('.k'))] = T(e.querySelector('.v'));
        const cells = (e) => e && ['.rk', '.nm span', '.dm', '.sh'].map((s) => T(e.querySelector(s)));
        const me = q('.list .prow.me');
        return { stamp: T(q('.stamp .sw')), line: T(q('.stamp small')), win: q('.stamp').classList.contains('win'),
          who: [...q('.who').children].map(T).filter(Boolean), pips: qa('.who .pips polygon').map((p) => p.getAttribute('fill') !== 'none'),
          icons: qa('.sch svg').length, nxt: !!q('.nxt'), tiles, yes: q('.tile.kc').classList.contains('yes'), no: q('.tile.kc').classList.contains('no'), note: T(q('.kcnote')),
          all: T(q('.bh .all')), heads: qa('.bh .hr').map(T), hint: T(q('.hint')), n: qa('.list .prow').length,
          me: me && { cells: cells(me), tag: T(me.querySelector('.tag')), tagName: me.tagName }, first: cells(q('.list .prow')), go: T(q('.go')) };
      })()`;
      const r = await cdp.ev(look);
      assert.deepEqual({ stamp: r.stamp, line: r.line, win: r.win }, { stamp: 'Defeated', line: 'All 23 players brought it down', win: true });
      assert.deepEqual(r.who, ['CRATERMAW', 'LVL 1', 'NORMAL', 'Lunar Rim', 'Fight 06:41']);
      assert.deepEqual(r.pips, [true, false, false, false, false]);
      assert.equal(r.icons, 1, 'the header holds an icon besides the pips');
      assert.equal(r.nxt, false, 'a defeat says when the next boss comes');
      assert.deepEqual(r.tiles, { 'Your rank': '7th of 23', 'Damage dealt': '3,164 1.4%', 'Kill credit': 'Yes', 'Time in fight': '06:38', 'Weak-spot hits': '9', Volleys: '4', 'Minions downed': '2', 'Times destroyed': '1', 'Daily streak': '5 days best 9' });
      assert.deepEqual({ yes: r.yes, no: r.no }, { yes: true, no: false });
      assert.equal(r.note, "You get the kill if you deal at least 1% of the boss's health. You dealt 1.4%.");
      assert.deepEqual({ all: r.all, heads: r.heads, hint: r.hint, n: r.n, go: r.go }, { all: 'All 23 players', heads: ['Damage', 'Share'], hint: 'Tap a name to report or block.', n: 23, go: 'Continue' });
      assert.deepEqual(r.me, { cells: ['7', 'Player AA', '3,164', '1.4%'], tag: 'YOU', tagName: 'DIV' });
      assert.deepEqual(r.first, ['1', 'Player AB', '11,300', '5.0%']);

      // under 1% on a defeat: the same sentence, and no kill credit
      await cardUp({ end: defeat({ me: 18, bp: 60 }), you: endYouFrame({ rank: 18, of: 23, dmg: 1356, shareBp: 60, credit: false, streak: 1, bestStreak: 1 }) });
      const r2 = await cdp.ev(look);
      assert.deepEqual({ rank: r2.tiles['Your rank'], dmg: r2.tiles['Damage dealt'], kc: r2.tiles['Kill credit'], no: r2.no, streak: r2.tiles['Daily streak'] },
        { rank: '18th of 23', dmg: '1,356 0.6%', kc: 'No', no: true, streak: '1 day best 1' });
      assert.equal(r2.note, "You get the kill if you deal at least 1% of the boss's health. You dealt 0.6%.");
    });

    await t('c16 an escape, over and under 1%', async () => {
      const H = 18 * 3600 + 3 * 60 + 51;
      const escape = (o) => endFrame({ kind: 'escape', rows: rowsOf(o), players: 23, bossPct: 14, secs: 600 });
      await cardUp({ end: escape(), you: endYouFrame({ rank: 7, of: 23, dmg: 3164, shareBp: 140, credit: false }), nextIn: H * 1000 + 500 });
      const r = await cdp.ev(FROZEN(`${TXT}
        at(WB.now()); const a = { stamp: T(q('.stamp .sw')), lose: q('.stamp').classList.contains('lose'), line: T(q('.stamp small')), nxt: T(q('.nxt')),
          who: [...q('.who').children].map(T).filter(Boolean), kc: T(q('.tile.kc .v')), no: q('.tile.kc').classList.contains('no'), note: T(q('.kcnote')) };
        at(WB.now() + 1000); const b = T(q('.nxt'));
        at(WB.now() + 60000); const c = T(q('.nxt'));
        return { a, b, c };`));
      assert.deepEqual({ stamp: r.a.stamp, lose: r.a.lose, line: r.a.line }, { stamp: 'Escaped', lose: true, line: 'It got away with 14% of its health left' });
      assert.deepEqual(r.a.who, ['CRATERMAW', 'LVL 1', 'NORMAL', 'Lunar Rim', 'Fight 10:00']);
      const secs = (s) => { const m = /^Next boss in (\d\d):(\d\d):(\d\d)$/.exec(s); assert.ok(m, 'the next boss line reads ' + J(s)); return +m[1] * 3600 + +m[2] * 60 + +m[3]; };
      const a = secs(r.a.nxt);
      assert.ok(Math.abs(a - H) <= 1, 'the next boss in ' + r.a.nxt);
      assert.equal(secs(r.b), a - 1, 'a second later');
      assert.equal(secs(r.c), a - 61, 'a minute after that');
      assert.deepEqual({ kc: r.a.kc, no: r.a.no }, { kc: 'No', no: true });
      assert.equal(r.a.note, 'The boss escaped, so nobody gets the kill. Had it fallen, your 1.4% would have counted (1% is enough).');

      await cardUp({ end: escape({ me: 18, bp: 60 }), you: endYouFrame({ rank: 18, of: 23, dmg: 1356, shareBp: 60, credit: false }), nextIn: 3600000 });
      assert.equal(await cdp.ev(`(() => { ${TXT} return T(q('.kcnote')); })()`), 'The boss escaped, so nobody gets the kill. You dealt 0.6%; 1% earns it.');
    });

    await t('c16 the list scrolls and your row stays pinned', async () => {
      await cardUp({ end: defeat({ n: 50 }), you: endYouFrame({ rank: 7, of: 50, dmg: 3164, shareBp: 140 }) });
      const look = `(() => { ${TXT} const l = q('.list'), p = q('.prow.pin'), lb = l.getBoundingClientRect(), pb = p.getBoundingClientRect();
        return { top: l.scrollTop, n: qa('.list .prow').length, pin: !p.hidden && p.getClientRects().length > 0, cells: ['.rk', '.nm span', '.tag.me'].map((s) => T(p.querySelector(s))),
          bottom: Math.abs(pb.bottom - lb.bottom), inside: pb.left >= lb.left - 0.5 && pb.right <= lb.right + 0.5, media: document.querySelectorAll('.wbc .prow svg, .wbc .prow img').length }; })()`;
      const a = await cdp.ev(look);
      assert.deepEqual({ n: a.n, pin: a.pin, media: a.media }, { n: 50, pin: false, media: 0 }, 'with your row in view');
      await cdp.ev(`(document.querySelector('.wbc .list').scrollTo({ top: 1e6, behavior: 'instant' }), true)`);
      if (!(await cdp.until(`!document.querySelector('.wbc .prow.pin').hidden`, 3000, 50))) throw new Error('your row left the list and no pinned copy showed');
      const b = await cdp.ev(look);
      assert.ok(b.top > 0, 'the list did not scroll');
      assert.deepEqual({ pin: b.pin, cells: b.cells, media: b.media }, { pin: true, cells: ['7', 'Player AA', 'YOU'], media: 0 });
      assert.ok(b.bottom < 1, 'the pinned row sits ' + b.bottom + ' px off the bottom of the list');
      assert.ok(b.inside, 'the pinned row is wider than the list');
      await cdp.ev(`(document.querySelector('.wbc .list').scrollTo({ top: 0, behavior: 'instant' }), true)`);
      if (!(await cdp.until(`document.querySelector('.wbc .prow.pin').hidden`, 3000, 50))) throw new Error('your row came back and the pinned copy stayed');
    });

    await t('c16 tap a name to report or block', async () => {
      const snap = await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23 }) });
      const aim = { ev: snap.ev, arena: snap.arena, h: hOf(2) };
      await cdp.ev(`($('accountBtn').dataset.state = 'in', window.__tx.length = 0, true)`);
      try {
        const a = await cdp.ev(`(${row(hOf(2))}.click(), ${MENU})`);
        assert.deepEqual(a, { head: 'Player AC', items: ['Report name', 'Block'], notes: [] });
        // the sheet is over the card, not under it
        assert.equal(await cdp.ev(`(() => { const k = document.querySelector('#pmenu .pmw').getBoundingClientRect(), e = document.elementFromPoint(k.left + k.width / 2, k.top + 10); return !!(e && e.closest('#pmenu')); })()`), true, 'the menu opened under the card');
        await cdp.ev(`(document.querySelector('#pmenu [data-pm="report"]').click(), document.querySelector('#pmenu [data-pm="ok"]').click(), true)`);
        const rep = await cdp.ev(`window.__tx.filter((m) => m.type === 'report')`);
        assert.equal(rep.length, 1, 'reports sent');
        const { id: rid, ...rf } = rep[0];
        assert.deepEqual(rf, { type: 'report', wb: aim });
        await cdp.ev(`(handle({ type: 'report', ok: true, id: ${J(rid)} }), true)`);
        if (!(await cdp.until(`$('pmenu').hidden`, 3000))) throw new Error("the report's answer did not close the sheet");

        await cdp.ev(`(${row(hOf(2))}.click(), document.querySelector('#pmenu [data-pm="block"]').click(), document.querySelector('#pmenu [data-pm="ok"]').click(), true)`);
        const blk = await cdp.ev(`window.__tx.filter((m) => m.type === 'block')`);
        assert.equal(blk.length, 1, 'blocks sent');
        const { id: bid, ...bf } = blk[0];
        assert.deepEqual(bf, { type: 'block', op: 'add', wb: aim });
        await cdp.ev(`(handle({ type: 'block', op: 'add', ok: true, id: ${J(bid)} }), true)`);
        if (!(await cdp.until(`$('pmenu').hidden`, 3000))) throw new Error("the block's answer did not close the sheet");
        // the row you blocked reads Blocked player at once
        assert.deepEqual(await cdp.ev(`(() => { const r = ${row(hOf(2))}; return [r.querySelector('.nm span').textContent, r.dataset.pmname, r.dataset.pmanon || null]; })()`), ['Blocked player', 'Blocked player', '1']);

        // your own row opens nothing
        assert.equal(await cdp.ev(`(document.querySelector('.wbc .list .prow.me').click(), ${MENU})`), null);
        assert.deepEqual(await cdp.ev(`window.__tx.filter((m) => m.type === 'wb' && m.op !== 'ping' && m.op !== 'aim')`), []);
      } finally {
        await cdp.ev(`($('accountBtn').dataset.state = 'out', true)`);
      }
    });

    await t('c16 a player with no account can be reported, not blocked', async () => {
      await cardUp({ end: defeat({ noacct: [3] }), you: endYouFrame({ rank: 7, of: 23 }) });
      await cdp.ev(`($('accountBtn').dataset.state = 'in', true)`);
      try {
        const g = await cdp.ev(`(${row(hOf(3))}.click(), ${MENU})`);
        assert.deepEqual(g, { head: 'Player AD', items: ['Report name'], notes: ['This guest has no account yet, so they cannot be blocked.'] });
        await cdp.ev(`(document.querySelector('#pmenu [data-pm="close"]').click(), true)`);
        const p = await cdp.ev(`(${row(hOf(4))}.click(), ${MENU})`);
        assert.deepEqual(p, { head: 'Player AE', items: ['Report name', 'Block'], notes: [] });
        await cdp.ev(`(document.querySelector('#pmenu [data-pm="close"]').click(), true)`);
      } finally {
        await cdp.ev(`($('accountBtn').dataset.state = 'out', true)`);
      }
    });

    await t('c16 a name you blocked reads Blocked player', async () => {
      const look = `(() => { const r = (h) => { const e = ${row("' + h + '")}; return [e.querySelector('.nm span').textContent, e.dataset.pmname, e.dataset.pmanon || null]; };
        return { blocked: r('${hOf(3)}'), unnamed: r('${hOf(5)}'), shown: document.querySelector('.wbc').innerHTML.includes('Player AD') }; })()`;
      await cardUp({ end: defeat({ names: { 5: null } }), you: endYouFrame({ rank: 7, of: 23, blocked: [] }) });
      assert.deepEqual(await cdp.ev(look), { blocked: ['Player AD', 'Player AD', null], unnamed: ['No callsign', 'No callsign', '1'], shown: true });
      // endYou names the players you have blocked, and may come after the card
      await cdp.ev(`(handle(${J(endYouFrame({ rank: 7, of: 23, blocked: [hOf(3)] }))}), true)`);
      const after = { blocked: ['Blocked player', 'Blocked player', '1'], unnamed: ['No callsign', 'No callsign', '1'], shown: false };
      assert.deepEqual(await cdp.ev(look), after);
      // a card that opens with it says so from the start
      await cardUp({ end: defeat({ names: { 5: null } }), you: endYouFrame({ rank: 7, of: 23, blocked: [hOf(3)] }) });
      assert.deepEqual(await cdp.ev(look), after);
    });

    await t('c16 Continue goes home, Back to your match resumes it', async () => {
      const go = `(() => { const b = document.querySelector('.wbc .go'), label = b.textContent.trim(); window.__tx.length = 0; b.click();
        return { label, active: wbActive(), card: !!document.querySelector('.wbc'), scr: (Bay.where() || {}).scr || null, wbf: $('game').classList.contains('wbf'), sent: window.__tx.slice() }; })()`;
      await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23 }) });
      assert.deepEqual(await cdp.ev(go), { label: 'Continue', active: false, card: false, scr: 'home', wbf: false, sent: [] });
      await cdp.ev(`(localStorage.setItem('cc_resume', JSON.stringify({ code: 'QWER', token: 'tok-held' })), true)`);
      try {
        await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23 }) });
        assert.deepEqual(await cdp.ev(go), { label: 'Back to your match', active: false, card: false, scr: null, wbf: false, sent: [{ type: 'resume', code: 'QWER', token: 'tok-held' }] });
      } finally {
        await cdp.ev(`(localStorage.removeItem('cc_resume'), true)`);
      }
    });

    await t('c16 the achievements earned in this fight are listed', async () => {
      const look = `(() => { ${TXT} const k = q('.sc').getBoundingClientRect(), g = q('.go').getBoundingClientRect(), r = q('.achrow');
        return { label: T(q('.scf > .k')), chips: qa('.achrow .ach').map((c) => [T(c.querySelector('b')), T(c.querySelector('span')), c.querySelectorAll('svg').length]),
          go: g.left >= k.left - 0.5 && g.right <= k.right + 0.5 && g.bottom <= k.bottom + 0.5, scrolls: !!r && r.scrollWidth > r.clientWidth + 1 }; })()`;
      const by = (id) => ACHIEVEMENTS.find((x) => x[0] === id);
      await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23, achievements: ['wb_volley', 'wb_l1', 'wb_sharp'] }) });
      const a = await cdp.ev(look);
      assert.equal(a.label, 'Achievements earned');
      assert.deepEqual(a.chips, ['wb_l1', 'wb_sharp', 'wb_volley'].map((id) => [by(id)[1], by(id)[2], 1]));
      assert.equal(a.go, true, 'Continue left the card');
      // all thirteen (and an id this build does not know): the row scrolls sideways and Continue stays on the card
      await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23, achievements: [...ACHIEVEMENTS.map((x) => x[0]).reverse(), 'wb_unknown'] }) });
      const b = await cdp.ev(look);
      assert.deepEqual(b.chips, ACHIEVEMENTS.map((x) => [x[1], x[2], 1]));
      assert.deepEqual({ scrolls: b.scrolls, go: b.go }, { scrolls: true, go: true });
      // none earned, or no record: no label and no chips
      await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23, achievements: null }) });
      const c = await cdp.ev(look);
      assert.deepEqual({ label: c.label, chips: c.chips, go: c.go }, { label: null, chips: [], go: true });
    });

    await t('c16 end over open layers', async () => {
      await cdp.ev(`(localStorage.removeItem('cc_wb_seen'), true)`);
      try {
        await openFight({});
        const S0 = await cdp.ev('Math.round(WB.now())'), E = S0 + 200;
        const r = await cdp.ev(FROZEN(`${TXT}
          const hud = document.querySelector('#wbHud'), drawn = (s) => { const e = hud.querySelector(s); return !!e && e.getClientRects().length > 0; };
          const look = () => ({ dead: hud.classList.contains('st-dead'), respawn: drawn('.respawn .card'), first: drawn('.wbft .card'), ask: !$('confirmLeave').classList.contains('hidden'),
            kind: WB.peek().cine.kind, card: !!q('.sc'), skip: WB.peek().cine.skip.finaleAt });
          window.__tx.length = 0;
          handle(${J(tickFrame({ t: S0 }))});
          handle(${J(hitFrame({ id: 1601, hits: [['AA', 150, 0, 1]] }))});
          at(${S0 + 10});
          $('leaveBtn').click();
          // two fingers down and panning, still held when the end comes
          const cv = canvas.getBoundingClientRect(), y = cv.top + cv.height / 2;
          const pe = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: cv.left + x, clientY: y, bubbles: true }));
          pe('pointerdown', 61, 300); pe('pointerdown', 62, 420); pe('pointermove', 61, 340); pe('pointermove', 62, 460);
          at(${S0 + 100}); const before = look();
          handle(${J(endFrame({ kind: 'defeat', at: E, rows: rowsOf(), players: 23 }))});
          const onEnd = { ask: !$('confirmLeave').classList.contains('hidden'), title: document.querySelector('#confirmLeave .result').textContent };
          handle(${J(endYouFrame({ rank: 7, of: 23 }))});
          at(${E + 10}); const replay = look();
          // the fingers come up in the replay: the end of a pan, not a tap to skip it
          pe('pointerup', 61, 340); pe('pointerup', 62, 460);
          at(${E + 600}); const released = look();
          WB.leave(); const asked = !$('confirmLeave').classList.contains('hidden');
          at(${E + 6990}); const last = look();
          at(${E + 7000}); const card = look();
          return { before, onEnd, replay, released, asked, last, card, leave: window.__tx.filter((m) => m.type === 'wb' && m.op === 'leave').length };`));
        assert.deepEqual(r.before, { dead: true, respawn: true, first: true, ask: true, kind: null, card: false, skip: null }, 'the layers before the end');
        assert.deepEqual(r.onEnd, { ask: false, title: 'Leave the game?' }, 'the Leave question when the end came');
        assert.deepEqual(r.replay, { dead: false, respawn: false, first: false, ask: false, kind: 'replay', card: false, skip: null }, 'in the replay');
        assert.deepEqual(r.released, { dead: false, respawn: false, first: false, ask: false, kind: 'replay', card: false, skip: null }, 'after the fingers came up');
        assert.equal(r.asked, false, 'Leave asked after the end');
        assert.deepEqual({ kind: r.last.kind, card: r.last.card }, { kind: 'finale', card: false }, 'at end.at + 6990');
        assert.deepEqual({ kind: r.card.kind, card: r.card.card }, { kind: null, card: true }, 'at end.at + 7000');
        assert.equal(r.leave, 0, 'a leave frame was sent');
      } finally {
        await cdp.ev(`(localStorage.setItem('cc_wb_seen', '1'), true)`);
      }
    });

    await t('c16 the card is legible', async () => {
      // measured once the card has slid in (its animation fills forwards)
      const MEASURE = `(async () => { ${TXT}
        await Promise.all(q('.sc').getAnimations().map((a) => a.finished));
        const sc = q('.sc'), k = sc.getBoundingClientRect(), m = q('.mine');
        const texts = qa('*').filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length);
        const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        // against the lightest of the card's own background (--sc-a, the top of its gradient)
        const BG = lum('rgb(22, 30, 48)'), ratio = (e) => (lum(getComputedStyle(e).color) + 0.05) / (BG + 0.05);
        const l = q('.list'), g = q('.go').getBoundingClientRect(), hit = (y) => { const e = document.elementFromPoint(g.left + g.width / 2, y); return !!(e && e.closest('.go')); };
        return { view: [innerWidth, innerHeight], card: [k.left, k.top, k.right, k.bottom].map(Math.round),
          small: texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className + ' ' + getComputedStyle(e).fontSize),
          clipped: texts.filter((e) => !e.closest('.list, .achrow, .pin')).filter((e) => { const b = e.getBoundingClientRect(); return b.left < k.left - 0.5 || b.right > k.right + 0.5 || b.top < k.top - 0.5 || b.bottom > k.bottom + 0.5; }).map((e) => e.className || e.tagName),
          // a number or a label wider than its tile, an achievement's name cut, your numbers taller than their column
          tiles: qa('.tile .k, .tile .v, .ach b').filter((v) => v.scrollWidth > v.clientWidth + 0.5).map((v) => T(v)), mine: m.scrollHeight <= m.clientHeight + 1,
          body: ['.kcnote', '.hint', '.stamp small', '.nxt'].map((s) => [s, Math.round(ratio(q(s)) * 100) / 100]),
          list: { overflowY: getComputedStyle(l).overflowY, scrolls: l.scrollHeight > l.clientHeight + 10 },
          goHit: [hit(g.top + g.height / 2 - 22), hit(g.top + g.height / 2 + 21)] }; })()`;
      const check = (r, what) => {
        console.log(`    c16 legible (${what}): card ${J(r.card)} in ${J(r.view)}, body contrast ${J(r.body.map((b) => b[1]))}`);
        assert.deepEqual(r.view, [874, 402]);
        assert.ok(r.card[0] >= 0 && r.card[1] >= 0 && r.card[2] <= 874 && r.card[3] <= 402, what + ': the card leaves the screen: ' + r.card);
        assert.deepEqual(r.small, [], what + ': text under 12 px');
        assert.deepEqual(r.clipped, [], what + ': text outside the card');
        assert.deepEqual(r.tiles, [], what + ': a number or a label wider than its tile, or a name cut');
        assert.equal(r.mine, true, what + ': your numbers overflow their column');
        for (const [s, ratio] of r.body) assert.ok(ratio >= 7, what + ': ' + s + ' has a contrast of ' + ratio);
        assert.deepEqual(r.list, { overflowY: 'auto', scrolls: true }, what + ': the list is not a scrolling element');
        assert.deepEqual(r.goHit, [true, true], what + ': Continue is not a 44 px target');
      };
      // the longest words the header can hold (the mega Warden in the Eclipse Temple, the next
      // boss a day away) and the widest numbers (23rd, six figures, 100%)
      await cardUp({ snap: { arenaId: 'eclipse', bossId: 'warden', lv: 5, megaAt: SERVER0 - 60000 },
        end: endFrame({ kind: 'escape', rows: rowsOf({ me: 23 }), players: 23, bossPct: 14, secs: 600 }),
        you: endYouFrame({ rank: 23, of: 23, dmg: 226000, shareBp: 10000, credit: false, secs: 600, weak: 1234, volleys: 123, minions: 99, deaths: 60, streak: 365, bestStreak: 365, achievements: ['wb_volley', 'wb_held', 'wb_streak'] }), nextIn: 86399000 });
      const w = await cdp.ev(MEASURE);
      assert.equal(await cdp.ev(`(() => { ${TXT} return [...q('.who').children].map(T).filter(Boolean).slice(0, 3).join(' '); })()`), 'ECLIPSE TITAN MEGA NIGHTMARE', 'the mega header');
      check(w, 'the widest card');
      await cardUp({ end: endFrame({ kind: 'escape', rows: rowsOf(), players: 23, bossPct: 14, secs: 600 }),
        you: endYouFrame({ rank: 7, of: 23, dmg: 3164, shareBp: 140, credit: false, streak: 5, bestStreak: 9, achievements: ['wb_volley', 'wb_held', 'wb_streak'] }), nextIn: 3600000 });
      check(await cdp.ev(MEASURE), 'the approved card');
      // a finger drag scrolls it
      const p = await cdp.ev(`(() => { const l = document.querySelector('.wbc .list'); l.scrollTo({ top: 0, behavior: 'instant' }); const k = l.getBoundingClientRect(); return { x: Math.round(k.left + k.width / 2), y: Math.round(k.top + k.height / 2) }; })()`);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      try {
        await cdp.send('Input.synthesizeScrollGesture', { x: p.x, y: p.y, yDistance: -160, gestureSourceType: 'touch', speed: 1200 });
        await cdp.until(`document.querySelector('.wbc .list').scrollTop > 40`, 2000, 50);
        const top = await cdp.ev(`document.querySelector('.wbc .list').scrollTop`);
        assert.ok(top > 40, 'a finger drag scrolled the list by ' + top + ' px');
      } finally {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      }
    });

    await t('c16 the card fits the visible page when the large viewport is taller', async () => {
      // Safari's vh and vw are its large viewport, the page with its bars put
      // away, so while the bars show they run past the page a player can see:
      // C24's simulator run found an upright iPhone 17 under the rotation shim
      // with 754 px of vh against 714 visible, and a card sized from them came
      // out about 738 px wide in that 714 px page, CONTINUE and the share column
      // cut off. Headless Chrome has no bars, so its large and visible viewports
      // are one. Here the large-viewport units (--vhu, --vwu) are given that
      // ratio by hand, the visible-page ones (--dvhu, --dvwu) stay true, and the
      // card must still sit inside the page.
      const R = 754 / 714;
      const root = (on) => cdp.ev(`(() => { const s = document.documentElement.style;
        if (${on}) { s.setProperty('--vhu', 'calc(1vh * ${R})'); s.setProperty('--vwu', 'calc(1vw * ${R})'); } else { s.removeProperty('--vhu'); s.removeProperty('--vwu'); }
        return true; })()`);
      await root(true);
      try {
        await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23, dmg: 3164, shareBp: 140, credit: true, secs: 398, streak: 5, bestStreak: 9 }) });
        const r = await cdp.ev(`(async () => { ${TXT}
          await Promise.all(q('.sc').getAnimations().map((a) => a.finished));
          const box = (e) => { const k = e.getBoundingClientRect(); return [k.left, k.top, k.right, k.bottom].map(Math.round); };
          // the stand-in is live: 100 large-viewport units are taller and wider than the page
          const p = document.createElement('div'); p.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;width:calc(100 * var(--vwu));height:calc(100 * var(--vhu))';
          document.body.appendChild(p); const lv = [p.getBoundingClientRect().width, p.getBoundingClientRect().height].map(Math.round); p.remove();
          return { view: [innerWidth, innerHeight], rotated: getComputedStyle(document.documentElement).getPropertyValue('--rotated').trim(), lv, card: box(q('.sc')), go: box(q('.go')), list: box(q('.list')) }; })()`);
        console.log(`    c16 large viewport ${J(r.lv)} over a ${J(r.view)} page: card ${J(r.card)}, Continue ${J(r.go)}, list ${J(r.list)}`);
        assert.deepEqual([r.view, r.rotated], [[874, 402], '0']);
        assert.deepEqual(r.lv, [Math.round(874 * R), Math.round(402 * R)], 'the large-viewport stand-in is not live');
        const inside = (b) => b[0] >= 0 && b[1] >= 0 && b[2] <= 874 && b[3] <= 402;
        assert.ok(inside(r.card), 'the card leaves the visible page: ' + r.card);
        assert.ok(inside(r.go), 'Continue leaves the visible page: ' + r.go);
        assert.ok(inside(r.list), 'the share column leaves the visible page: ' + r.list);
      } finally {
        await root(false);
      }
    });

    await t('c16 held sideways without the shim, the card fits when only the large viewport is taller', async () => {
      // A phone held sideways in Safari needs no rotation shim: the page is
      // landscape (--rotated 0) and Safari's bars sit above and below it, so
      // its large viewport (vh, the page with the bars put away) is taller
      // than the page a player sees, while vw is the page's own width.
      // styles.css sets --dvhu and --dvwu from dvh and dvw in landscape, and
      // the card is sized from those (C24's fix, ruling C10-N33 (2)), so it
      // must fit however tall the large viewport is. Headless Chrome has no
      // bars: only --vhu is given a taller value here by hand, the ratio
      // C24's simulator run measured (754 / 714; any ratio above about 1.02
      // would carry a card sized from --vhu past the page's foot), and
      // --vwu, --dvhu and --dvwu stay true.
      const R = 754 / 714;
      const root = (on) => cdp.ev(`(() => { const s = document.documentElement.style;
        if (${on}) s.setProperty('--vhu', 'calc(1vh * ${R})'); else s.removeProperty('--vhu');
        return true; })()`);
      await root(true);
      try {
        await cardUp({ end: defeat(), you: endYouFrame({ rank: 7, of: 23, dmg: 3164, shareBp: 140, credit: true, secs: 398, streak: 5, bestStreak: 9 }) });
        const r = await cdp.ev(`(async () => { ${TXT}
          await Promise.all(q('.sc').getAnimations().map((a) => a.finished));
          const box = (e) => { const k = e.getBoundingClientRect(); return [k.left, k.top, k.right, k.bottom].map(Math.round); };
          // the stand-in is live: 100 large-viewport units are taller than the page, and as wide
          const p = document.createElement('div'); p.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;width:calc(100 * var(--vwu));height:calc(100 * var(--vhu))';
          document.body.appendChild(p); const lv = [p.getBoundingClientRect().width, p.getBoundingClientRect().height].map(Math.round); p.remove();
          return { view: [innerWidth, innerHeight], rotated: getComputedStyle(document.documentElement).getPropertyValue('--rotated').trim(), lv, card: box(q('.sc')), go: box(q('.go')), list: box(q('.list')) }; })()`);
        console.log(`    c16 sideways, large viewport ${J(r.lv)} over a ${J(r.view)} page: card ${J(r.card)}, Continue ${J(r.go)}, list ${J(r.list)}`);
        assert.deepEqual([r.view, r.rotated], [[874, 402], '0'], 'not a landscape page without the shim');
        assert.deepEqual(r.lv, [874, Math.round(402 * R)], 'the large-viewport stand-in is not live');
        const inside = (b) => b[0] >= 0 && b[1] >= 0 && b[2] <= 874 && b[3] <= 402;
        assert.ok(inside(r.card), 'the card leaves the visible page: ' + r.card);
        assert.ok(inside(r.go), 'Continue leaves the visible page: ' + r.go);
        assert.ok(inside(r.list), 'the share column leaves the visible page: ' + r.list);
      } finally {
        await root(false);
      }
    });

    await t('c16 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c17: the home timer and joining -------------------------------------------
// The spawn timer on home (spec 2.1, approved screens section A) and JOIN (spec
// 2.3), as rulings C10-N26 and C10-N29 settle them: while the timer shows,
// home's tank is drawn no larger than keeps its top, at the top of its 7u bob,
// 3.5u under the timer's tallest state, and the size that needs is never under
// 0.60 (the three-line layout sits 1u tighter for it); the LVL badge has no
// pips and no level word (the word is in its aria-label); below 874 x 402 a
// name may step down to 15u and the other words to 13u; the 44 px is the tap
// target, hit-tested. Every state frame is stamped with the page's own clock,
// so the server offset is 0 and the times on the timer are exact.
if (want('c17')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const IPHONE17 = ':root{--sa-l:62px;--sa-r:62px;--sa-b:21px;--sa-t:0px}';
  const VIEWS = [
    { name: '667x375', w: 667, h: 375 }, { name: '812x375', w: 812, h: 375 }, { name: '874x402', w: 874, h: 402 },
    { name: '874x402 iPhone 17 safe areas', w: 874, h: 402, css: IPHONE17 },
    { name: '932x430', w: 932, h: 430 }, { name: '568x320', w: 568, h: 320 }, { name: '1194x834 iPad', w: 1194, h: 834 }, { name: '834x1194 iPad portrait', w: 834, h: 1194 },
  ];
  // every home_fit viewport without and with the test safe areas (C10-N26 (6))
  const CONFIGS = VIEWS.flatMap((v) => (v.css ? [v] : [v, { ...v, name: v.name + ' + test safe areas', css: IPHONE17 }]));
  const QUIET = '*,*::before,*::after{transition:none !important;animation:none !important}';
  const NAMES = Object.values(BOSSES).flatMap((b) => [b.name, b.mega]);
  const SECRET = [...NAMES, ...Object.values(ARENAS).map((a) => a.name.toUpperCase()), ...LEVELS.slice(1).map((l) => l.word), 'LVL', 'MEGA'];
  const liveOf = (id, mega, o = {}) => ({ lv: BOSSES[id].level, boss: id, arena: BOSSES[id].arena, mega, ends: 462000 - 300, players: 23, full: false, ...o });
  const COUNT = { next: 15154000 - 300 }, FINAL = { next: 299000 - 300 };
  const STATES = [['count', COUNT], ['final', FINAL],
    ...Object.keys(BOSSES).flatMap((id) => [['live ' + BOSSES[id].name, { live: liveOf(id, false) }], ['mega ' + BOSSES[id].mega, { live: liveOf(id, true) }]])];
  // __wbs(o) hands the page a state frame; __toasts records every toast as it is added.
  const INSTALL = `(() => {
    window.__wbs = (o) => { const n = Date.now(); const live = o.live ? Object.assign({}, o.live, { ends: n + o.live.ends }) : null;
      handle({ type: 'wb', op: 'state', on: o.on !== false, dev: null, now: n, next: o.next == null ? null : n + o.next, live }); return true; };
    window.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) if (nd.classList && nd.classList.contains('toast-item')) window.__toasts.push(nd.textContent); }).observe($('toast'), { childList: true });
    return true; })()`;
  const style = (id, css) => cdp.ev(`(() => { let s = document.getElementById(${JSON.stringify(id)}); if (!s) { s = document.createElement('style'); s.id = ${JSON.stringify(id)}; document.head.appendChild(s); }
    s.textContent = ${JSON.stringify(css || '')}; return true; })()`);
  const fresh = async (opts = {}) => { await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, ...opts }); await stubSocket(cdp); await cdp.ev(INSTALL); };
  // A state frame; with `enter`, it lands while another screen is up and home is then entered (no turn plays).
  const wbs = (o, enter) => cdp.ev(enter ? `(Bay.show('settings'), __wbs(${JSON.stringify(o)}), Bay.show('home'), true)` : `__wbs(${JSON.stringify(o)})`);
  const READ = `(() => { const b = document.querySelector('#bay .wbt'); if (!b) return null;
    const T = (e) => (e ? e.textContent.replace(/\\s+/g, ' ').trim() : null), q = (s) => b.querySelector(s);
    const lvb = q('.lvb'), dg = q('.dg');
    return { hidden: b.classList.contains('hidden'), tag: b.tagName, cls: [...b.classList], aria: b.getAttribute('aria-label'), lay: b.dataset.lay || null,
      lab: q('.lab') ? q('.lab').innerText.trim() : null,
      dg: dg ? [...dg.children].map((i) => (i.classList.contains('c') ? ':' : i.querySelector('.f0').textContent)).join('') : null,
      live: q('.live') ? q('.live').innerText.trim() : null, bell: !!q('.bell svg'),
      badge: T(lvb), badgeAria: lvb ? lvb.getAttribute('aria-label') : null, badgeBg: lvb ? getComputedStyle(lvb).backgroundColor : null,
      pips: b.querySelectorAll('.pip, .pips').length, name: T(q('.bn')), left: T(q('[data-k=left]')), ppl: T(q('[data-k=ppl]')),
      join: T(q('.join')), anim: getComputedStyle(b).animationName, text: b.innerText.replace(/\\s+/g, ' ').trim(),
      labels: [...b.querySelectorAll('[aria-label],[title]')].map((e) => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '')).join(' ') };
  })()`;
  const read = () => cdp.ev(READ);
  // Where the timer is, against the card, the tap target, the words, the rest of home and the tank.
  const MEASURE = `(async () => {
    const b = document.querySelector('#bay .wbt'), R = (e) => e.getBoundingClientRect();
    const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:-9999px;top:0;height:0;width:' + css; document.body.appendChild(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
    const u = len('calc(var(--u) * 1000)') / 1000;
    const boards = [...document.querySelectorAll('#bay .boards .board')], card = R(boards[2]), p = R(b);
    // the tap target: a 44 px band from the timer's top, across the card's width, all of it the timer's
    let miss = null;
    for (let i = 0; i <= 12 && !miss; i++) for (const dy of [0.5, 11, 22, 33, 43.5]) {
      const x = card.left + 0.5 + (card.width - 1) * i / 12, y = p.top + dy, e = document.elementFromPoint(x, y);
      if (!e || !b.contains(e)) { miss = [+x.toFixed(1), +y.toFixed(1), e ? (e.className || e.tagName) : null]; break; }
    }
    const sizes = [];
    for (const e of b.querySelectorAll('*')) if ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) sizes.push([e.classList.contains('bn') ? 'name' : 'text', parseFloat(getComputedStyle(e).fontSize), e.textContent.trim()]);
    const over = [];
    const inside = (row, kids) => { const rr = R(row); for (const ch of kids) { if (ch.classList.contains('grow') || getComputedStyle(ch).display === 'none') continue; const c = R(ch); if (c.right > rr.right + 0.25 || c.left < rr.left - 0.25) over.push(ch.className || ch.tagName); } };
    for (const row of b.querySelectorAll('.row, .tc')) inside(row, row.children);
    const cs = getComputedStyle(b), box = { right: p.right - parseFloat(cs.borderRightWidth), left: p.left + parseFloat(cs.borderLeftWidth) };
    for (const ch of b.children) { const c = R(ch); if (c.right > box.right + 0.25 || c.left < box.left - 0.25) over.push('panel>' + (ch.className || ch.tagName)); }
    const hit = (a) => a.left < p.right - 0.01 && a.right > p.left + 0.01 && a.top < p.bottom - 0.01 && a.bottom > p.top + 0.01;
    const others = [...boards, ...document.querySelectorAll('#bay .top .chip, #bay .pnl:not(.hidden), #bay .lbar')].filter((e) => hit(R(e))).map((e) => e.className);
    // the tank's own pixels under the visible panel, at the top of its 7u bob
    const img = document.querySelector('#bay .tankw img'); await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, W, H).data;
    const ib = R(img), kx = ib.width / W, ky = ib.height / H, bob = 7 * u;
    let gap = Infinity, cols = 0;
    for (let x = 0; x < W; x++) { const x0 = ib.left + x * kx; if (x0 + kx <= p.left || x0 >= p.right) continue;
      for (let y = 0; y < H; y++) if (d[(y * W + x) * 4 + 3] > 0) { cols++; gap = Math.min(gap, ib.top + y * ky - bob - p.bottom); break; } }
    // THE SIZE THE TANK NEEDS UNDER THIS PANEL, the suite's own reading with no
    // floor (ruling C10-N29 (1)): the same sprite scaled about its own origin
    // (the floor under its middle), the largest size in 0.0025 steps at which
    // every column top under the panel stays 3.5u under it at the top of the bob.
    const ics = getComputedStyle(img), k1 = ics.scale === 'none' ? 1 : parseFloat(ics.scale), to = ics.transformOrigin.split(' ').map(parseFloat);
    const ul = ib.left - to[0] * (1 - k1), ut = ib.top - to[1] * (1 - k1), sx = kx / k1, sy = ky / k1, ox = ul + to[0], oy = ut + to[1];
    const tops = [];
    for (let x = 0; x < W; x++) { let y = 0; while (y < H && !(d[(y * W + x) * 4 + 3] > 0)) y++; tops.push(y < H ? y : -1); }
    let need = null;
    for (let i = 0; i <= 280 && need === null; i++) {
      const k = (1000 - 2.5 * i) / 1000; let ok = true;
      for (let x = 0; x < W && ok; x++) {
        if (tops[x] < 0) continue;
        const xl = ox + k * (ul + x * sx - ox); if (xl + k * sx <= p.left || xl >= p.right) continue;
        if (oy + k * (ut + tops[x] * sy - oy) - bob - p.bottom < 3.5 * u) ok = false;
      }
      if (ok) need = k;
    }
    return { u, vw: innerWidth, vh: innerHeight, card: [card.left, card.top, card.right, card.bottom], p: [p.left, p.top, p.right, p.bottom], miss, sizes, over, others, gap, cols, need,
      scale: getComputedStyle(img).scale, rscale: getComputedStyle(document.querySelector('#bay .refl img')).scale, lay: b.dataset.lay || null };
  })()`;
  const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;
  const CANT = 'Can\'t join right now. Try again in a few minutes.';
  // The countdown as it is going to read: a drum that is turning already carries its new digit on f1.
  const DG = `[...document.querySelectorAll('#bay .wbt .dg > i')].map((i) => (i.classList.contains('c') ? ':' : i.querySelector('.f1').textContent || i.querySelector('.f0').textContent)).join('')`;
  const clickTimer =() => cdp.ev(`(document.querySelector('#bay .wbt').click(), true)`);
  const wbTx = () => cdp.ev(`window.__tx.filter((f) => f.type === 'wb' && f.op !== 'ping')`);
  const joins = () => cdp.ev(`window.__tx.filter((f) => f.type === 'wb' && f.op === 'join').length`);
  try {
    // ---- the sweep: every viewport, with and without the safe areas, every state ----
    const sweep = [];
    let sweepErr = null;
    await fresh();
    await style('c17q', QUIET);
    try {
      for (const v of CONFIGS) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 2, mobile: false });
        await style('c17sa', v.css || '');
        await cdp.ev(`(__wbs({ on: false }), Bay.show('settings'), Bay.show('home'), true)`);
        await sleep(120);
        const none = await cdp.ev(`(() => { const b = document.querySelector('#bay .wbt'); const i = document.querySelector('#bay .tankw img');
          return { there: !!b, hidden: !!b && b.classList.contains('hidden'), scale: getComputedStyle(i).scale, r: getComputedStyle(document.querySelector('#bay .refl img')).scale }; })()`);
        sweep.push({ v: v.name, state: 'none', none });
        for (const [name, o] of STATES) {
          await wbs(o, true);
          sweep.push({ v: v.name, state: name, m: await cdp.ev(MEASURE) });
          if (o.live) {   // Loading, in the same layout
            await cdp.ev(`(wbJoin('test'), true)`);
            sweep.push({ v: v.name, state: name + ' (Loading)', m: await cdp.ev(MEASURE), join: (await read()).join });
            await cdp.ev(`(wbJoinEnd(), true)`);
          }
        }
      }
    } catch (e) { sweepErr = e; }
    await style('c17sa', '');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
    const big = (m) => m.vw >= 874 && m.vh >= 402;

    await t('c17 the timer sits under the Boss Fight card, exactly its width', () => {
      if (sweepErr) throw sweepErr;
      assert.equal(sweep.length, CONFIGS.length * (1 + STATES.length + STATES.filter((s) => s[1].live).length));
      for (const s of sweep) {
        const at = '[' + s.v + ', ' + s.state + '] ';
        if (s.none) { assert.ok(s.none.there && s.none.hidden, at + 'a timer shows with the World Boss off'); continue; }
        const m = s.m, [cl, , cr, cb] = m.card, [pl, pt, pr, pb] = m.p;
        assert.ok(near(pr - pl, cr - cl), at + 'width ' + (pr - pl) + ' against the card ' + (cr - cl));
        assert.ok(near(pl, cl) && near(pr, cr), at + 'edges ' + [pl, pr] + ' against the card ' + [cl, cr]);
        assert.ok(near(pt - cb, Math.max(3, 5 * m.u)), at + 'gap ' + (pt - cb) + ' against ' + Math.max(3, 5 * m.u));
        assert.equal(m.miss, null, at + 'the 44 px tap target misses at ' + JSON.stringify(m.miss));
        for (const [k, fs, txt] of m.sizes) {
          const floor = big(m) ? 12 : Math.min(12, (k === 'name' ? 15 : 13) * m.u);
          assert.ok(fs >= floor - 0.01, at + '"' + txt + '" is ' + fs + ' px, under ' + floor.toFixed(2));
        }
        assert.deepEqual(m.over, [], at + 'a row is over its width');
        assert.deepEqual(m.others, [], at + 'the timer overlaps');
        if (s.join !== undefined) assert.equal(s.join, 'Loading', at + 'JOIN does not read Loading');
      }
      console.log('    c17 placed: ' + CONFIGS.length + ' viewports x ' + STATES.length + ' states (+ Loading), widths and gaps within 0.5 px');
    });

    // Every row is checked and the first failure at each viewport is reported,
    // so a fault shows every size it breaks (ruling C10-N26 (6): RED at 874x402).
    await t('c17 the tank stays whole under the timer (rulings C10-N26, C10-N29)', () => {
      if (sweepErr) throw sweepErr;
      const low = {}, needs = {}, bad = new Map();
      for (const s of sweep) {
        const at = '[' + s.v + ', ' + s.state + '] ', fail = (msg) => { if (!bad.has(s.v)) bad.set(s.v, at + msg); };
        if (s.none) { if (!(s.none.scale === '1' || s.none.scale === 'none')) fail('the tank is not its own size with the timer hidden: ' + s.none.scale); continue; }
        const m = s.m, k = m.scale === 'none' ? 1 : parseFloat(m.scale);
        if (!(m.need >= 0.6 - 1e-9)) fail('under this panel the tank needs k = ' + m.need + ', under 0.60 (ruling C10-N29 (1))');
        else if (!(m.cols > 0)) fail('no tank column under the timer was sampled');
        else if (!(m.gap >= 0)) fail('an opaque tank pixel is inside the timer (' + m.gap.toFixed(2) + ' px)');
        else if (!(m.gap >= 3.5 * m.u - 0.5)) fail('the tank comes ' + m.gap.toFixed(2) + ' px under the timer, not 3.5u (' + (3.5 * m.u).toFixed(2) + ')');
        else if (!(k >= 0.6 - 1e-9 && k <= 1)) fail('the tank is drawn at ' + k);
        else if (m.rscale !== m.scale) fail('the reflection does not follow the tank: ' + m.rscale + ' against ' + m.scale);
        low[s.v] = Math.min(low[s.v] === undefined ? 1 : low[s.v], k);
        needs[s.v] = Math.min(needs[s.v] === undefined ? 1 : needs[s.v], m.need === null ? 0 : m.need);
      }
      console.log('    c17 smallest tank per viewport (drawn / needed): ' + Object.keys(low).map((v) => v + ' ' + low[v].toFixed(4) + ' / ' + needs[v].toFixed(4)).join('; '));
      if (bad.size) throw new Error(bad.size + ' viewport(s) fail, the first row at each: ' + [...bad.values()].join(' | '));
    });

    await fresh();
    await t('c17 four states', async () => {
      assert.equal((await read()).hidden, true, 'a timer before any state frame');
      await wbs({ on: true, next: null }, false);
      assert.equal((await read()).hidden, true, 'on, with nothing to count to and nothing live');
      await wbs(COUNT, true);
      let r = await read();
      assert.equal(r.tag, 'BUTTON');
      assert.equal(r.hidden, false);
      assert.ok(r.cls.includes('s-count'), r.cls.join(' '));
      assert.equal(r.lab, 'WORLD BOSS IN');
      assert.equal(r.dg, '04:12:34');
      assert.equal(r.dg, hhmmss(15154));
      assert.ok(r.bell, 'no bell');
      assert.ok(!r.cls.includes('glow'));
      await wbs(FINAL, false);
      await cdp.until(`!document.querySelector('#bay .wbslot .slab')`, 3000);
      r = await read();
      assert.ok(r.cls.includes('s-final') && r.cls.includes('glow'), r.cls.join(' '));
      assert.equal(r.dg, '00:04:59');
      assert.equal(r.anim, 'wbtbreathe');
      for (const id of Object.keys(BOSSES)) {
        const B = BOSSES[id], L = LEVELS[B.level], rgb = 'rgb(' + [1, 3, 5].map((k) => parseInt(L.color.slice(k, k + 2), 16)).join(', ') + ')';
        await wbs({ live: liveOf(id, false) }, true);
        r = await read();
        assert.ok(r.cls.includes('s-live'), r.cls.join(' '));
        assert.equal(r.live, 'LIVE'); assert.equal(r.badge, 'LVL ' + B.level); assert.equal(r.badgeAria, 'LVL ' + B.level + ', ' + L.word);
        assert.equal(r.badgeBg, rgb); assert.equal(r.name, B.name); assert.equal(r.left, '07:42'); assert.equal(r.left, mmss(462));
        assert.equal(r.ppl, '23'); assert.equal(r.join, 'JOIN'); assert.equal(r.pips, 0);
        assert.equal(r.aria, 'Join the World Boss: ' + B.name + ', LVL ' + B.level + ', ' + L.word + ', 8 minutes left');
        await wbs({ live: liveOf(id, true) }, true);
        r = await read();
        assert.ok(r.cls.includes('s-mega'), r.cls.join(' '));
        assert.equal(r.badge, 'MEGA'); assert.equal(r.badgeAria, 'MEGA, LVL ' + B.level + ', ' + L.word); assert.equal(r.pips, 0);
        assert.equal(r.name, B.mega); assert.equal(r.join, 'JOIN');
        assert.equal(r.aria, 'Join the World Boss: ' + B.mega + ', MEGA, LVL ' + B.level + ', ' + L.word + ', 8 minutes left');
      }
      assert.equal((await read()).text.includes('BRUTAL'), false, 'the level word is on the timer');
      // the live state ending goes straight back to the countdown: no result state
      await wbs({ live: liveOf('hydra', false) }, true);
      await wbs({ next: 19 * 3600000 + 26 * 60000 + 51000 - 300, live: null }, false);
      await cdp.until(`!document.querySelector('#bay .wbslot .slab')`, 3000);
      r = await read();
      assert.ok(r.cls.includes('s-count'), r.cls.join(' '));
      assert.equal(r.dg, '19:26:51');
      await wbs({ on: false }, false);
      assert.equal((await read()).hidden, true, 'the timer outlived the World Boss being switched off');
      // reduced motion: the final five minutes without the glow
      await fresh({ reduced: true });
      await wbs(FINAL, true);
      r = await read();
      assert.ok(r.cls.includes('s-final') && r.cls.includes('calm') && !r.cls.includes('glow'), r.cls.join(' '));
      assert.equal(r.anim, 'none');
    });

    await fresh();
    await t('c17 the LIVE clock is the arena a join would use', async () => {
      await wbs({ live: liveOf('hydra', false, { ends: 600000 - 300 }) }, true);
      assert.equal((await read()).left, '10:00');
      await sleep(1100);
      assert.equal((await read()).left, '09:59', 'the clock does not tick');
    });

    // Ruling C10-N29 (4). 04:13:29 to 04:12:30 is one minute rounded (253): two
    // of the clock's own ticks, then 57 more seconds landed as state frames
    // (each goes through placeWbTimer as a tick does), and the label is never
    // written; the next second rounds to 252 and writes it once.
    await t('c17 the label says the minute and is not rewritten every second', async () => {
      await fresh();
      await wbs({ next: 15209000 - 300 }, true);
      assert.equal((await read()).aria, 'World Boss in 4 hours 13 minutes');
      await cdp.ev(`(() => { const b = document.querySelector('#bay .wbt'); window.__aria = [];
        new MutationObserver((ms) => { for (const m of ms) window.__aria.push(b.getAttribute('aria-label')); }).observe(b, { attributes: true, attributeFilter: ['aria-label'] }); return true; })()`);
      if (!(await cdp.until(DG + ` === '04:13:27'`, 4000, 50))) throw new Error('the clock did not tick twice: ' + (await cdp.ev(DG)));
      let ticks = 2;
      for (let s = 15206; s >= 15150; s--) {
        assert.equal(await cdp.ev(`(__wbs(${JSON.stringify({ next: s * 1000 - 300 })}), ${DG})`), hhmmss(s), 'the second ' + hhmmss(s) + ' did not show');
        ticks++;
      }
      assert.equal(ticks, 59);
      assert.deepEqual(await cdp.ev('window.__aria'), [], 'the label was written within the minute');
      assert.equal((await read()).aria, 'World Boss in 4 hours 13 minutes');
      await wbs({ next: 15149000 - 300 }, false);
      assert.deepEqual(await cdp.ev('window.__aria'), ['World Boss in 4 hours 12 minutes'], 'the next minute was not written once');
      await wbs(FINAL, false);
      await cdp.until(`!document.querySelector('#bay .wbslot .slab')`, 3000);
      assert.equal((await read()).aria, 'World Boss in 5 minutes');
      // C10-N30 (4): the live label (boss, level, minutes left) follows the same rule, mega too
      for (const mega of [false, true]) {
        await fresh();
        const B = BOSSES.hydra, L = LEVELS[B.level], nm = mega ? B.mega : B.name, pre = 'Join the World Boss: ' + nm + ', ' + (mega ? 'MEGA, ' : '') + 'LVL ' + B.level + ', ' + L.word + ', ';
        await wbs({ live: liveOf('hydra', mega, { ends: 15209000 - 300 }) }, true);
        assert.equal((await read()).aria, pre + '4 hours 13 minutes left');
        await cdp.ev(`(() => { const b = document.querySelector('#bay .wbt'); window.__aria = [];
          new MutationObserver((ms) => { for (const m of ms) window.__aria.push(b.getAttribute('aria-label')); }).observe(b, { attributes: true, attributeFilter: ['aria-label'] }); return true; })()`);
        if (!(await cdp.until(`document.querySelector('#bay .wbt [data-k=left]').textContent === '253:27'`, 4000, 50))) throw new Error('the live clock did not tick twice: ' + (await cdp.ev(`document.querySelector('#bay .wbt [data-k=left]').textContent`)));
        let lt = 2;
        for (let s = 15206; s >= 15150; s--) {
          await cdp.ev(`__wbs(${JSON.stringify({ live: liveOf('hydra', mega, { ends: s * 1000 - 300 }) })})`);
          lt++;
        }
        assert.equal(lt, 59);
        assert.deepEqual(await cdp.ev('window.__aria'), [], (mega ? 'mega' : 'live') + ' label written within the minute');
        await wbs({ live: liveOf('hydra', mega, { ends: 15149000 - 300 }) }, false);
        assert.deepEqual(await cdp.ev('window.__aria'), [pre + '4 hours 12 minutes left'], 'the next minute was not written once');
      }
      await fresh();
      await wbs({ live: liveOf('hydra', false, { ends: 20000 - 300 }) }, true);
      assert.ok((await read()).aria.endsWith(', under a minute left'), (await read()).aria);
    });

    await t('c17 the slab turns in 3D; reduced motion crossfades', async () => {
      const SAMPLE = (ms) => `new Promise((done) => { const out = []; const t0 = performance.now();
        const f = () => { const s = document.querySelector('#bay .wbslot .slab');
          out.push({ slab: s ? s.style.transform : null, persp: s ? getComputedStyle(s.parentElement).perspective : null,
            faces: [...document.querySelectorAll('#bay .wbslot .face')].map((e) => e.style.opacity),
            rx: [...document.querySelectorAll('#bay .wbslot *')].filter((e) => /rotateX\\((?!0(\\.0+)?deg)/.test(e.style.transform)).map((e) => e.className),
            drum: [...document.querySelectorAll('#bay .wbt:not(.face) .dg .dr')].map((e) => e.style.transform).filter(Boolean),
            sx: [...document.querySelectorAll('#bay .wbslot *')].some((e) => /scale[XY]?\\(/.test(e.style.transform)) });
          if (performance.now() - t0 < ${ms}) requestAnimationFrame(f); else done(out); }; requestAnimationFrame(f); })`;
      for (const reduced of [false, true]) {
        await fresh({ reduced });
        const mode = reduced ? 'reduced motion' : 'motion';
        await wbs(COUNT, true);
        await sleep(200);
        const go = cdp.ev(SAMPLE(1000));
        await wbs({ live: liveOf('hydra', false) }, false);
        const turn = await go;
        // back to the countdown, then one second off it: a digit rolls (and the clock's own tick rolls one too)
        const drumGo = cdp.ev(SAMPLE(1900));
        await wbs({ live: null, next: 15154000 - 1300 }, false);
        await sleep(900);
        await wbs({ live: null, next: 15154000 - 2300 }, false);
        const roll = await drumGo;
        if (!reduced) {
          assert.ok(turn.some((x) => /rotateX\(-?\d/.test(x.slab || '') && !/rotateX\(-?0(\.0+)?deg\)/.test(x.slab)), mode + ': the slab never turned: ' + JSON.stringify(turn.slice(0, 4)));
          assert.ok(turn.filter((x) => x.slab).every((x) => x.persp && x.persp !== 'none'), mode + ': the slab turns with no perspective');
          assert.ok(roll.some((x) => x.drum.some((d) => /rotateX\(-?[1-9]/.test(d))) || turn.some((x) => x.drum.some((d) => /rotateX\(-?[1-9]/.test(d))), mode + ': no digit rolled on its drum');
        } else {
          assert.ok(turn.every((x) => !x.rx.length && !x.drum.length), mode + ': something turned: ' + JSON.stringify(turn.find((x) => x.rx.length || x.drum.length)));
          assert.ok(roll.every((x) => !x.drum.length), mode + ': a digit rolled');
          assert.ok(turn.some((x) => x.faces.some((o) => +o > 0.02 && +o < 0.98)), mode + ': no crossfade: ' + JSON.stringify(turn.slice(0, 6)));
        }
        assert.ok(turn.every((x) => !x.sx), mode + ': a scaleX/scaleY squash');
        // the tank's size change: 0.4 s, instant under reduced motion
        const tr = await cdp.ev(`(() => { const c = getComputedStyle(document.querySelector('#bay .tankw img')); const p = c.transitionProperty.split(',').map((x) => x.trim()), d = c.transitionDuration.split(',').map((x) => parseFloat(x));
          const i = p.indexOf('scale'); return i < 0 ? null : d[i % d.length]; })()`);   // a shorter list repeats (CSS Transitions 1, 2)
        if (reduced) assert.ok(tr !== null && tr <= 0.001, mode + ': the tank size changes over ' + tr + ' s');
        else assert.equal(tr, 0.4, mode + ': the tank size change is not 0.4 s');
      }
    });

    // THE MORPH CONTRACT (RL-30) and the timer's data-self slot: home repainted
    // in the middle of a turn (as a cc:social or cc:wb repaint does) keeps the
    // turn, the button and what it shows.
    await t('c17 a repaint of home leaves the timer to itself', async () => {
      await fresh();
      await wbs(COUNT, true);
      await sleep(200);
      const r = await cdp.ev(`(() => { const b = document.querySelector('#bay .wbt'); b.__c17 = 1;
        __wbs(${JSON.stringify({ live: liveOf('hydra', false) })});
        const during = !!document.querySelector('#bay .wbslot .slab'), html = b.innerHTML, style = b.getAttribute('style');
        Bay.show('home');
        const b2 = document.querySelector('#bay .wbt');
        return { during, after: !!document.querySelector('#bay .wbslot .slab'), same: b2 === b && b2.__c17 === 1, cls: [...b2.classList],
          html: b2.innerHTML === html, style: b2.getAttribute('style') === style, aria: b2.getAttribute('aria-label') }; })()`);
      assert.ok(r.during, 'no turn began');
      assert.ok(r.after, 'the repaint cut the turn short');
      assert.ok(r.same, 'the repaint replaced the timer');
      assert.ok(r.cls.includes('s-live') && !r.cls.includes('hidden'), r.cls.join(' '));
      assert.ok(r.html && r.style, 'the repaint changed what the timer shows or where it stands');
      assert.equal(r.aria, 'Join the World Boss: NEON HYDRA, LVL 3, BRUTAL, 8 minutes left');
      if (!(await cdp.until(`!document.querySelector('#bay .wbslot .slab')`, 3000))) throw new Error('the turn never ended');
      assert.equal((await read()).name, 'NEON HYDRA');
    });

    await fresh();
    await t('c17 nothing about the boss before spawn', async () => {
      for (const o of [COUNT, FINAL]) {
        await wbs(o, true);
        const r = await read();
        const slot = await cdp.ev(`document.querySelector('#bay .wbslot').innerHTML.toUpperCase()`);
        for (const w of SECRET) {
          assert.ok(!r.text.toUpperCase().includes(w), 'the timer shows ' + w);
          assert.ok(!r.labels.toUpperCase().includes(w), 'the timer\'s labels say ' + w);
          assert.ok(!slot.includes(w), 'the timer\'s markup holds ' + w);
        }
      }
    });

    await t('c17 a page with no account sees the timer and can join', async () => {
      await fresh();
      assert.equal(await cdp.ev(`!!(window.Cloud && typeof Cloud.hasSession === 'function' && Cloud.hasSession())`), false, 'the page has an account');
      await wbs({ live: liveOf('hydra', false) }, true);
      assert.equal((await read()).hidden, false);
      await clickTimer();
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('no join was sent');
      const want = await cdp.ev(`({ type: 'wb', op: 'join', rack: WB_HOST.rack(), skin: mySkin() })`);
      const j = (await wbTx()).filter((f) => f.op === 'join');
      assert.deepEqual(j, [want]);
      assert.ok(Array.isArray(want.rack) && want.rack.length === 3 && typeof want.skin === 'string', JSON.stringify(want));
      const n0 = await cdp.ev('window.__tx.length');
      await inject(cdp, [{ type: 'wb', op: 'noid' }]);
      const claim = await cdp.ev(`window.__tx.slice(${n0}).filter((f) => f.type === 'name')`);
      assert.equal(claim.length, 1, 'no name claim after noid: ' + JSON.stringify(await cdp.ev(`window.__tx.slice(${n0})`)));
      assert.equal(claim[0].account, undefined, 'the claim was made for an account');
      assert.equal((await read()).join, 'Loading');
      assert.equal(await joins(), 1, 'joined again before the claim was answered');
      await inject(cdp, [{ type: 'name', ok: true, name: 'Dusty Mesa' }]);
      assert.equal(await joins(), 2, 'no second join once the claim was answered');
      const j2 = (await wbTx()).filter((f) => f.op === 'join');
      assert.deepEqual(j2[1], want);
      await inject(cdp, [{ type: 'name', ok: true, name: 'Dusty Mesa' }]);
      assert.equal(await joins(), 2, 'a later name reply joined again');
    });

    await t('c17 the refusals', async () => {
      const TEXT = {
        claim: 'Can\'t join right now. Try again in a few minutes.',
        address: 'Too many players on this connection are already in this World Boss.',
        full: 'All World Boss arenas are full. Try again in a minute.',
      };
      const cases = [
        ['a refused claim', [{ type: 'wb', op: 'noid' }, { type: 'name', ok: false, error: 'unavailable' }], TEXT.claim],
        ['busy address', [{ type: 'wb', op: 'busy', why: 'address' }], TEXT.address],
        ['full', [{ type: 'wb', op: 'full' }], TEXT.full],
      ];
      await fresh();
      await wbs({ live: liveOf('hydra', false) }, true);
      for (const [what, frames, text] of cases) {
        const n = await joins();
        await clickTimer();
        if (!(await cdp.until(`window.__tx.filter((f) => f.type === 'wb' && f.op === 'join').length > ${n}`, 20000, 100))) throw new Error(what + ': no join was sent');
        assert.equal((await read()).join, 'Loading', what);
        const t0 = await cdp.ev('window.__toasts.length');
        await inject(cdp, frames);
        if (!(await cdp.until(`window.__toasts.length > ${t0}`, 5000, 50))) throw new Error(what + ': no toast');
        assert.deepEqual(await cdp.ev(`window.__toasts.slice(${t0})`), [text], what);
        assert.equal((await read()).join, 'JOIN', what + ': still Loading after the refusal');
      }
    });

    // Ruling C10-N29 (2): no answer at all in 15 s, and a socket that is down,
    // say what a refused claim says and give JOIN back.
    await t('c17 a join with no answer gives up after 15 s, and so does one with no socket', async () => {
      await fresh();
      await wbs({ live: liveOf('hydra', false) }, true);
      const t0 = await cdp.ev('window.__toasts.length'), s0 = Date.now();
      await clickTimer();
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('no join was sent');
      assert.equal((await read()).join, 'Loading');
      if (!(await cdp.until(`window.__toasts.length > ${t0}`, 20000, 100))) throw new Error('no toast in 20 s');
      const took = Date.now() - s0;
      assert.ok(took >= 14900 && took <= 18000, 'it gave up after ' + took + ' ms, not 15 s');
      assert.deepEqual(await cdp.ev(`window.__toasts.slice(${t0})`), [CANT]);
      assert.equal((await read()).join, 'JOIN', 'still Loading after the wait');
      assert.equal(await cdp.ev('wbJoinLoading()'), false);
      assert.equal(await joins(), 1);
      await cdp.ev('(S.ws.readyState = 3, true)');
      const t1 = await cdp.ev('window.__toasts.length');
      await clickTimer();
      if (!(await cdp.until(`window.__toasts.length > ${t1}`, 20000, 100))) throw new Error('no toast with the socket down');
      assert.deepEqual(await cdp.ev(`window.__toasts.slice(${t1})`), [CANT]);
      assert.equal((await read()).join, 'JOIN', 'still Loading with the socket down');
      assert.equal(await joins(), 1, 'a join went with the socket down');
    });

    await t('c17 JOIN reads Loading until the fight opens', async () => {
      await fresh({ init: `try { localStorage.setItem('cc_wb_seen', '1'); } catch {}` });
      await wbs({ live: liveOf('hydra', false) }, true);
      await clickTimer();
      let r = await read();
      assert.equal(r.join, 'Loading'); assert.equal(r.aria, 'Loading');
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('no join was sent');
      await sleep(300);
      assert.equal((await read()).join, 'Loading', 'Loading ended before the fight opened');
      assert.equal(await cdp.ev('wbJoinLoading()'), true);
      await clickTimer();
      assert.equal(await joins(), 1, 'a second tap while Loading joined again');
      await cdp.ev(`(handle(${JSON.stringify(snapFrame({ arenaId: 'skyline', bossId: 'hydra', lv: 3 }))}), true)`);
      if (!(await cdp.until('wbActive()', 20000))) throw new Error('the fight never opened');
      assert.equal(await cdp.ev('wbJoinLoading()'), false, 'still Loading with the fight open');
    });

    await t('c17 the pulse and the Join sheet', async () => {
      await fresh();
      assert.equal(await cdp.ev('Bay.wbJoinSheet()'), false, 'a sheet with nothing live');
      await wbs({ live: liveOf('hydra', false) }, true);
      const p = await cdp.ev(`(() => { Bay.wbPulse(); const b = document.querySelector('#bay .wbt'); return { cls: b.classList.contains('pulse'), anim: getComputedStyle(b).animationName }; })()`);
      assert.ok(p.cls && /wbtpulse/.test(p.anim), JSON.stringify(p));
      if (!(await cdp.until(`!document.querySelector('#bay .wbt').classList.contains('pulse')`, 3000))) throw new Error('the pulse never ended');
      await sleep(400);
      assert.equal(await cdp.ev(`document.querySelector('#bay .wbt').classList.contains('pulse')`), false, 'it pulsed again');
      const SHEET = `(() => { const s = document.querySelector('.wbs'); if (!s || s.hidden) return null;
        return { line: s.querySelector('.wbs-l').textContent.trim(), buttons: [...s.querySelectorAll('button')].map((b) => b.textContent.trim()), role: s.getAttribute('role'), bayInert: $('bay').inert }; })()`;
      assert.equal(await cdp.ev('Bay.wbJoinSheet()'), true);
      assert.deepEqual(await cdp.ev(SHEET), { line: 'NEON HYDRA is live. Join now?', buttons: ['Join', 'Not now'], role: 'dialog', bayInert: true });
      const n0 = (await wbTx()).length;
      await cdp.ev(`([...document.querySelectorAll('.wbs button')].find((b) => b.textContent.trim() === 'Not now').click(), true)`);
      assert.equal(await cdp.ev(SHEET), null, 'Not now left the sheet up');
      assert.equal(await cdp.ev(`$('bay').inert`), false);
      await sleep(500);
      assert.equal((await wbTx()).length, n0, 'Not now sent something');
      assert.equal(await cdp.ev('Bay.wbJoinSheet()'), true);
      await cdp.ev(`([...document.querySelectorAll('.wbs button')].find((b) => b.textContent.trim() === 'Join').click(), true)`);
      assert.equal(await cdp.ev(SHEET), null, 'Join left the sheet up');
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('Join sent no join');
    });

    await t('c17 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c18: matches, deep links and alert taps -----------------------------------
// In a match when a World Boss goes live (spec 2.2, 9.6): a banner under the
// top HUD for 8 s, once per live event per match, in three wordings. An online
// match with no other human in it gets `Join now` (a button), which holds the
// match (no leave goes, cc_resume is kept) and joins the fight; leaving the
// fight takes the player back to it through that record. A match with people
// gets `Join when this match ends`, and its game-over overlay the `Join the
// World Boss` button while the boss is live; the server's busy {why: 'match'}
// is how a match the page took for one without people turns out to have them.
// An offline match gets `Finish this match to join`. Under reduced motion the
// banner fades in place. The duel is a real one against the computer on this
// suite's own server, so the seat held for it is the server's.
if (want('c18')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const SEEN = `try { localStorage.setItem('cc_wb_seen', '1'); } catch {}`;
  const liveOf = (id, mega, players = 7) => ({ lv: BOSSES[id].level, boss: id, arena: BOSSES[id].arena, mega, ends: 400000, players, full: false });
  // __wbs(live) hands the page a state frame (live null: nothing up, the next
  // spawn in an hour); __shows counts each time the banner is shown and keeps
  // when it was shown and hidden; __toasts records every toast.
  const INSTALL = `(() => {
    window.__wbs = (live) => { const n = Date.now(); handle({ type: 'wb', op: 'state', on: true, dev: null, now: n, next: live ? null : n + 3600000, live: live ? Object.assign({}, live, { ends: n + live.ends }) : null }); return true; };
    window.__shows = 0; window.__shownAt = 0; window.__hiddenAt = 0;
    // each record's class list after it is the next record's oldValue, or the element's own for the last
    new MutationObserver((ms) => { ms.forEach((m, i) => {
      const was = String(m.oldValue || '').split(/\\s+/), now = String(i + 1 < ms.length ? ms[i + 1].oldValue : m.target.getAttribute('class')).split(/\\s+/);
      if (now.includes('show') && !was.includes('show')) { window.__shows++; window.__shownAt = performance.now(); }
      if (now.includes('hidden') && !was.includes('hidden')) window.__hiddenAt = performance.now();
    }); }).observe($('wbBanner') || document.createElement('i'), { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    window.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) if (nd.classList && nd.classList.contains('toast-item')) window.__toasts.push(nd.textContent); }).observe($('toast'), { childList: true });
    return true; })()`;
  const BANNER = `(() => { const el = $('wbBanner'); if (!el) return {}; const b = el.querySelector('.wbn'), cs = getComputedStyle(el);
    return { hidden: el.classList.contains('hidden'), show: el.classList.contains('show'), text: el.textContent, button: !!el.querySelector('button'),
      tag: b ? b.tagName : null, transform: cs.transform, transition: cs.transitionProperty, calm: el.classList.contains('calm') }; })()`;
  const banner = () => cdp.ev(BANNER);
  const wbs = (live) => cdp.ev(`__wbs(${JSON.stringify(live)})`);
  const event = async (live) => { await wbs(null); await wbs(live); };
  const shows = () => cdp.ev('window.__shows');
  const sent = () => cdp.ev('JSON.parse(JSON.stringify(window.__tx))');
  const solo = (id, mega) => `WORLD BOSS LIVE · ${mega ? BOSSES[id].mega : BOSSES[id].name} LVL ${BOSSES[id].level} · Join now`;
  const PEOPLE = 'WORLD BOSS LIVE · Join when this match ends', OFFLINE = 'WORLD BOSS LIVE · Finish this match to join';
  const GAMEOVER = { type: 'gameover', winner: 0, hp: [100, 0] };
  const OVER = `(() => { const b = $('wbJoinBtn'); return { overlay: !$('overlay').classList.contains('hidden'), shown: !!b && !b.classList.contains('hidden') && b.getClientRects().length > 0, text: b ? b.textContent.trim() : null }; })()`;
  let held = null, terr = 0;
  try {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: TAP_SOCKET + '\n' + SEEN });
    await cdp.ev(INSTALL);
    await launchDuel(cdp);
    held = await cdp.ev(`localStorage.getItem('cc_resume')`);

    await t('c18 the banner, three ways', async () => {
      assert.ok(held && JSON.parse(held).code, 'the duel left no cc_resume: ' + held);
      assert.deepEqual(await cdp.ev(`({ local: S.local, kind: wbMatchKind() })`), { local: false, kind: 'solo' });
      // the twin of wb-const.js BOSSES the banner names the boss from
      assert.deepEqual(await cdp.ev('JSON.parse(JSON.stringify(WB_BANNER_BOSS))'),
        Object.fromEntries(Object.entries(BOSSES).map(([id, b]) => [id, [b.name, b.mega, b.level]])));
      let n = await shows();
      for (const id of Object.keys(BOSSES)) for (const mega of [false, true]) {
        await event(liveOf(id, mega));
        const b = await banner();
        assert.equal(b.text, solo(id, mega));
        assert.equal(b.button, true, 'the solo banner is not a button'); assert.equal(b.tag, 'BUTTON');
        assert.equal(b.hidden, false); assert.equal(b.show, true);
        assert.equal(await shows(), ++n, 'a new event showed no banner');
      }
      // under the top HUD, clear of the camera button and the menu either side
      // of it, inside the stage, a 44 px tap target, its words 12 px at least,
      // with the longest name at 874 x 402 and at 568 x 320
      await event(liveOf('stormwing', true)); n++;
      try {
        for (const [w, h] of [[874, 402], [568, 320]]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
          await sleep(150);
          const g = await cdp.ev(`(() => { const R = (e) => e.getBoundingClientRect(), el = $('wbBanner').querySelector('.wbn'), b = R(el), st = R($('stage'));
            const hit = ['camBtn', 'metaBtn'].filter((id) => { const r = R($(id)); return r.width > 0 && !(r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom); });
            return { hit, h: b.height, inside: b.left >= st.left && b.right <= st.right && b.top >= st.top, font: parseFloat(getComputedStyle(el).fontSize) }; })()`);
          assert.deepEqual(g.hit, [], w + ' x ' + h + ': the banner covers ' + g.hit.join(', '));
          assert.ok(g.h >= 44 && g.inside && g.font >= 12, w + ' x ' + h + ': ' + JSON.stringify(g));
        }
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
      }
      // with motion: it slides as it fades
      const m = await banner();
      assert.equal(m.calm, false);
      assert.ok(/transform/.test(m.transition) && /opacity/.test(m.transition), m.transition);
      // 8 s, then gone; and once gone it stays gone for the rest of that
      // event: the player count moving, a fusion, a repeat
      await event(liveOf('cratermaw', false)); n++;
      if (!(await cdp.until(`window.__hiddenAt > window.__shownAt`, 12000, 50))) throw new Error('the banner never went');
      const dt = await cdp.ev('window.__hiddenAt - window.__shownAt');
      assert.ok(dt >= 8000 && dt <= 9000, 'the banner was up ' + dt.toFixed(0) + ' ms');
      await wbs(liveOf('cratermaw', false, 8)); await wbs(liveOf('cratermaw', true, 9)); await wbs(liveOf('cratermaw', true, 9));
      assert.equal(await shows(), n, 'the same event showed its banner twice');
      assert.equal((await banner()).hidden, true);
      // a match with people (a squad's start): not a button
      await cdp.ev(`(handle({ type: 'squad', op: 'start', ok: true, code: S.code }), true)`);
      assert.equal(await cdp.ev('wbMatchKind()'), 'people');
      await event(liveOf('stormwing', false)); n++;
      const p = await banner();
      assert.equal(p.text, PEOPLE); assert.equal(p.button, false); assert.equal(p.hidden, false);
      assert.equal(await shows(), n);
      assert.deepEqual((await sent()).filter((f) => f.type === 'wb' || f.type === 'leave'), [], 'a banner sent something');
      await cdp.ev('(S.wbPeople = false, true)');
    });

    await t('c18 Join now holds the match', async () => {
      await stubSocket(cdp);
      await cdp.ev('(window.__terr = S.terrain, true)');
      await event(liveOf('hydra', false));
      assert.equal((await banner()).text, solo('hydra', false));
      await cdp.ev(`($('wbBanner').querySelector('button').click(), true)`);
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('Join now sent no join');
      const k = await cdp.ev(`({ playing: S.playing, same: S.terrain === window.__terr, resume: localStorage.getItem('cc_resume') })`);
      assert.deepEqual(k, { playing: true, same: true, resume: held }, 'the match was not kept until the fight opened');
      await cdp.ev(`(handle(${JSON.stringify(snapFrame({ arenaId: 'skyline', bossId: 'hydra', lv: 3 }))}), true)`);
      if (!(await cdp.until('wbActive()', 20000))) throw new Error('the fight never opened');
      const f = await sent();
      assert.equal(f.filter((x) => x.type === 'wb' && x.op === 'join').length, 1);
      assert.equal(f.filter((x) => x.type === 'leave').length, 0, 'a leave was sent');
      const r = await cdp.ev(`({ playing: S.playing, anim: S.anim, terrain: S.terrain, resume: localStorage.getItem('cc_resume'), wbf: $('game').classList.contains('wbf'),
        overlay: !$('overlay').classList.contains('hidden'), banner: !$('wbBanner').classList.contains('hidden'), kind: wbMatchKind() })`);
      assert.deepEqual(r, { playing: false, anim: null, terrain: null, resume: held, wbf: true, overlay: false, banner: false, kind: 'fight' });
    });

    await t('c18 back to the held match after the fight', async () => {
      const h = JSON.parse(held);
      // the real socket back, as after a drop: it resumes the fight, not the match
      await cdp.ev(`(window.connect = window.__connect, window.__tx = [], S.ws = null, S.connected = false, connect(), true)`);
      if (!(await cdp.until(`S.connected === true && window.__tx.some((f) => f.type === 'wb' && f.op === 'resume')`, 15000, 100))) throw new Error('the new socket never resumed the fight');
      assert.equal((await sent()).filter((f) => f.type === 'resume').length, 0, 'the held match was resumed from inside the fight');
      await cdp.ev(`(WB.leave(), $('leaveYesBtn').click(), true)`);
      const f = await sent();
      assert.equal(f.filter((x) => x.type === 'wb' && x.op === 'leave').length, 1);
      assert.deepEqual(f.filter((x) => x.type === 'resume'), [{ type: 'resume', code: h.code, token: h.token }]);
      if (!(await cdp.until(`S.playing === true && S.code === ${JSON.stringify(h.code)} && !!S.terrain && !wbActive() && $('game').classList.contains('active') && !$('game').classList.contains('wbf')`, 15000, 100)))
        throw new Error('the held match never came back: ' + JSON.stringify(await cdp.ev(`({ playing: S.playing, code: S.code, active: wbActive() })`)));
    });

    await t('c18 a refused join turns the banner', async () => {
      await stubSocket(cdp);
      await cdp.ev('(window.__terr = S.terrain, true)');
      await event(liveOf('scorpion', false));
      assert.equal((await banner()).text, solo('scorpion', false));
      await cdp.ev(`($('wbBanner').querySelector('button').click(), true)`);
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('Join now sent no join');
      const n = await shows();
      await cdp.ev(`(handle({ type: 'wb', op: 'busy', why: 'match' }), true)`);
      const b = await banner();
      assert.equal(b.text, PEOPLE); assert.equal(b.button, false); assert.equal(b.hidden, false);
      assert.equal(await shows(), n + 1);
      assert.deepEqual(await cdp.ev(`({ playing: S.playing, same: S.terrain === window.__terr, loading: wbJoinLoading(), kind: wbMatchKind() })`),
        { playing: true, same: true, loading: false, kind: 'people' });
      await cdp.ev(`(handle(${JSON.stringify(GAMEOVER)}), true)`);
      if (!(await cdp.until(`!$('overlay').classList.contains('hidden')`, 10000))) throw new Error('no game-over overlay');
      assert.deepEqual(await cdp.ev(OVER), { overlay: true, shown: true, text: 'Join the World Boss' });
      assert.deepEqual(await cdp.ev(`({ people: S.wbPeople, banner: !$('wbBanner').classList.contains('hidden') })`), { people: false, banner: false });
    });

    await t('c18 the game-over button only while live', async () => {
      await wbs(null);
      assert.equal((await cdp.ev(OVER)).shown, false, 'the button stayed with nothing live');
      await wbs(liveOf('scorpion', true));
      assert.equal((await cdp.ev(OVER)).shown, true, 'the button did not come back with the boss live');
      await cdp.ev('(window.__tx = [], true)');
      await cdp.ev(`($('wbJoinBtn').click(), true)`);
      if (!(await cdp.until(`window.__tx.some((f) => f.type === 'wb' && f.op === 'join')`, 20000, 100))) throw new Error('the button sent no join');
      const f = (await sent()).map((x) => x.type + (x.op ? ':' + x.op : ''));
      assert.ok(f.indexOf('leave') >= 0 && f.indexOf('leave') < f.indexOf('wb:join'), 'the room was not left before the join: ' + f.join(', '));
      // the fight opens over the overlay, and takes it away
      await cdp.ev(`(handle(${JSON.stringify(snapFrame({ arenaId: 'geode', bossId: 'scorpion', lv: 2 }))}), true)`);
      if (!(await cdp.until('wbActive()', 20000))) throw new Error('the fight never opened');
      assert.deepEqual(await cdp.ev(`({ over: !$('overlay').classList.contains('hidden'), code: S.code, rematch: $('rematchBtn').style.display })`), { over: false, code: null, rematch: 'none' });
      // a new create is a match the page knows nothing of yet
      await cdp.ev(`(S.wbPeople = true, intent({ type: 'create', mode: 'duel', max: 2, name: myName(), skin: mySkin() }), true)`);
      assert.equal(await cdp.ev('S.wbPeople'), false);
    });

    await t('c18 a squad Ready refused in a fight', () => {
      // RL-12: the server's 'in_fight' for a Ready (spec 9.6) has its own sentence
      const src = readFileSync(join(ROOT, 'public/bay.js'), 'utf8');
      const a = src.indexOf('const SOC_ERR = {'), b = src.indexOf('\n};', a), c = src.indexOf('function socErr('), d = src.indexOf('\n}', c);
      const none = src.match(/^const SQ_NONE = .*;$/m);          // the one constant SOC_ERR reads
      assert.ok(a >= 0 && b > a && c >= 0 && d > c && none, 'SOC_ERR, socErr or SQ_NONE moved');
      const socErr = new Function(none[0] + '\n' + src.slice(a, b + 3) + '\n' + src.slice(c, d + 2) + '\nreturn socErr;')();
      assert.equal(socErr('squad.ready', 'no_rack'), 'Your rack does not suit this mode. Check your weapons and try again.', 'the extract does not read SOC_ERR');
      assert.equal(socErr('squad.ready', 'in_fight'), 'You are in a World Boss fight. Leave it to get ready.');
    });

    // reduced motion, and an offline match
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, reduced: true, init: SEEN });
    await cdp.ev(INSTALL);
    await stubSocket(cdp);
    await cdp.ev(`(S.connected = false, S.ws = null, startLocal({ type: 'ai', difficulty: cpuDifficulty, name: myName(), skin: mySkin() }), true)`);
    if (!(await cdp.until(`S.local === true && S.playing === true && !!S.terrain`, 15000))) throw new Error('no offline match');

    await t('c18 offline, and under reduced motion', async () => {
      assert.equal(await cdp.ev('wbMatchKind()'), 'offline');
      await event(liveOf('hydra', false));
      const b = await banner();
      assert.equal(b.text, OFFLINE); assert.equal(b.button, false); assert.equal(b.hidden, false);
      assert.equal(b.calm, true); assert.equal(b.transform, 'none'); assert.equal(b.transition, 'opacity');
      // an alert's tap in an offline match is the banner again, though this event's was shown
      await cdp.ev('(wbBannerHide(true), true)');
      const n = await shows();
      await cdp.ev(`(onPushTap('/?wb=1'), true)`);
      await sleep(50);
      assert.equal(await shows(), n + 1, 'the tap showed no banner');
      assert.equal((await banner()).text, OFFLINE);
      await cdp.ev(`(handle(${JSON.stringify(GAMEOVER)}), true)`);
      if (!(await cdp.until(`!$('overlay').classList.contains('hidden')`, 10000))) throw new Error('no game-over overlay');
      assert.deepEqual(await cdp.ev(OVER), { overlay: true, shown: false, text: 'Join the World Boss' }, 'an offline match offered the fight');
      assert.deepEqual(await cdp.ev('window.__toasts.filter((x) => /World Boss/.test(x))'), []);
    });

    await t('c18 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- c19: alerts, the two switches and Quiet at night ----------------------------
// WHY C19 EXISTS. From build 10 one device's push subscription carries two
// kinds of alert, Nudges and World Boss alerts, with Quiet at night beside
// them (spec 8). The failures this block pins would each be invisible until a
// player noticed: a World Boss opt-in that quietly turns turn nudges on (or
// off), a switch that shows the browser's permission instead of what the
// server stores for this device, a permission prompt before the player has
// read what it is for, a switch that cannot turn alerts off, quiet hours that
// stay in the zone the player left, and Bay controls running off a small
// screen once the new rows are in. The browser's push machinery
// (Notification, the service worker's PushManager) and the app's push plugin
// are stubs installed before any page script; the socket is the recorder, and
// the server's answers are frames handed to the page's own handle().
if (want('c19')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const ENDPOINT = 'https://push.invalid/c19-device';
  const WEB_PUSH = `(() => {
    window.__perm = { now: 'default', answer: 'granted', asks: 0 };
    const N = function Notification() {};
    Object.defineProperty(N, 'permission', { get: () => window.__perm.now });
    N.requestPermission = () => { window.__perm.asks++; window.__perm.now = window.__perm.answer; return Promise.resolve(window.__perm.answer); };
    Object.defineProperty(window, 'Notification', { value: N, configurable: true, writable: true });
    window.__push = { sub: null, made: 0 };
    const mk = () => ({ endpoint: ${JSON.stringify(ENDPOINT)}, toJSON() { return { endpoint: this.endpoint, expirationTime: null, keys: { p256dh: 'c19-p256dh', auth: 'c19-auth' } }; } });
    const pushManager = { getSubscription: () => Promise.resolve(window.__push.sub), subscribe: () => { window.__push.made++; window.__push.sub = mk(); return Promise.resolve(window.__push.sub); } };
    const reg = { pushManager, scope: location.origin + '/' };
    const sw = navigator.serviceWorker;
    Object.defineProperty(sw, 'ready', { value: Promise.resolve(reg), configurable: true });
    sw.getRegistration = () => Promise.resolve(reg);
    sw.register = () => Promise.resolve(reg);
    window.__PushManager = window.PushManager;
  })();`;
  // The app (getPlatform 'android'), as test/deeplink.mjs builds it: CC_SERVER
  // pinned null so config.js cannot aim the socket at the production host, and
  // any socket or fetch to that host refused. The plugin answers
  // checkPermissions with __cap.perm, requestPermissions with __cap.answer,
  // and register() with the token on its 'registration' event, async (never,
  // while __cap.silent: a phone whose token does not come).
  const NATIVE = `(() => {
    Object.defineProperty(window, 'CC_SERVER', { get: () => null, set: () => {}, configurable: false });
    const PROD = 'tanks.abarabrothers.com';
    const RealWS = window.WebSocket;
    const G = function (url, p) { if (String(url).indexOf(PROD) !== -1) throw new Error('c19: refused a socket to production'); return new RealWS(url, p); };
    G.prototype = RealWS.prototype; G.OPEN = RealWS.OPEN; G.CONNECTING = RealWS.CONNECTING; G.CLOSING = RealWS.CLOSING; G.CLOSED = RealWS.CLOSED;
    window.WebSocket = G;
    const realFetch = window.fetch.bind(window);
    window.fetch = (i, o) => { const u = typeof i === 'string' ? i : String((i && i.url) || i); if (u.indexOf(PROD) !== -1) return Promise.reject(new TypeError('c19: refused a fetch to production')); return realFetch(i, o); };
    window.__cap = { perm: 'granted', answer: 'granted', calls: [], token: 'c19-native-token' };
    const live = new Map();
    const Push = {
      addListener(ev, cb) { __cap.calls.push('addListener:' + ev); if (!live.has(ev)) live.set(ev, []); live.get(ev).push(cb); return { remove: async () => {} }; },
      removeAllListeners: async () => { __cap.calls.push('removeAllListeners'); live.clear(); },
      checkPermissions: async () => { __cap.calls.push('checkPermissions'); return { receive: __cap.perm }; },
      requestPermissions: async () => { __cap.calls.push('requestPermissions'); __cap.perm = __cap.answer; return { receive: __cap.answer }; },
      register: async () => { __cap.calls.push('register'); if (__cap.silent) return; setTimeout(() => (live.get('registration') || []).forEach((cb) => cb({ value: __cap.token })), __cap.regDelay || 0); },
    };
    window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { PushNotifications: Push } };
  })();`;
  const TOASTS = `(() => { window.__toasts = []; new MutationObserver((ms) => { for (const m of ms) for (const nd of m.addedNodes) if (nd.classList && nd.classList.contains('toast-item')) window.__toasts.push(nd.textContent); }).observe($('toast'), { childList: true }); return true; })()`;
  const TEXT = 'Get a phone alert 5 minutes before each day\'s World Boss, and once a day if one turns MEGA while you\'re not in the fight. You can turn this off any time in Bay controls.';
  const QUIET_LINE = 'Quiet at night is on: no alerts from 22:00 to 08:00 your time.';
  const ON = 'World Boss alerts on: 5 minutes before each World Boss, and when one turns MEGA.';
  const OFF = 'World Boss alerts off.';
  const REFUSED = 'Notifications are off for this app. You can allow them in your phone\'s Settings.';
  const NEED = 'Alerts need the app or the installed web app on this device';
  const NUDGES_ON = 'Nudges on: your turn, and squad invites from friends.';
  const FAILED = 'Could not turn on World Boss alerts here.';
  const WB_ROW = ['wbAlerts', 'World Boss alerts', '5 minutes before each World Boss, and when one turns MEGA'];
  const QUIET_ROW = ['wbQuiet', 'Quiet at night (22:00-08:00)', 'No World Boss alerts from 22:00 to 08:00 your time'];
  const NUDGES_ROW = ['notify', 'Nudges', 'Your turn, and squad invites from friends'];
  const STATE = (extra = {}) => ({ type: 'wb', op: 'state', on: true, next: Date.now() + 2 * 3600e3, live: null, dev: null, now: Date.now(), ...extra });
  let TZ = null;
  const ROW = (o = {}) => ({ type: 'pushPrefs', row: true, nudges: false, wb: false, quiet: true, tz: TZ, ...o });
  const sent = (type) => cdp.ev(`JSON.parse(JSON.stringify(window.__tx.filter((f) => f.type === ${JSON.stringify(type)})))`);
  const clearTx = () => cdp.ev('(window.__tx.length = 0, true)');
  const waitSent = async (type, what, n = 1) => {
    if (!(await cdp.until(`window.__tx.filter((f) => f.type === ${JSON.stringify(type)}).length >= ${n}`, 8000, 50))) throw new Error(what + ': no ' + type + ' was sent');
    const a = await sent(type); return a[a.length - 1];
  };
  const waitToast = async (text) => { if (!(await cdp.until(`window.__toasts.includes(${JSON.stringify(text)})`, 8000, 50))) throw new Error('no toast "' + text + '": ' + JSON.stringify(await cdp.ev('window.__toasts'))); };
  const click = (sel) => cdp.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); e.click(); return true; })()`);
  const TIMER = '#bay .wbslot .wbt[data-wbt]:not(.hidden)';
  const home = async () => {
    await cdp.ev(`(Bay.show('home'), true)`);
    if (!(await cdp.until(`!!document.querySelector(${JSON.stringify(TIMER)}) && !!document.querySelector(${JSON.stringify(TIMER + ' .bell')})`, 6000))) throw new Error('no countdown on home');
  };
  const bell = () => cdp.ev(`(() => { const b = document.querySelector(${JSON.stringify(TIMER)}); return { on: b.querySelector('.bell').classList.contains('on'), pressed: b.getAttribute('aria-pressed') }; })()`);
  const SHEET = `(() => { const s = document.querySelector('.wba'); if (!s || s.hidden) return null;
    return { title: s.querySelector('.wba-t').textContent, text: [...s.querySelectorAll('p')].map((p) => p.textContent), buttons: [...s.querySelectorAll('button')].map((b) => b.textContent),
      role: s.getAttribute('role'), modal: s.getAttribute('aria-modal'), focus: document.activeElement && document.activeElement.textContent, bayInert: $('bay').inert }; })()`;
  const sheet = () => cdp.ev(SHEET);
  const askOn = async () => { await click(TIMER); if (!(await sheet())) throw new Error('the bell opened no sheet'); await click('.wba [data-k=on]'); };
  const rows = () => cdp.ev(`[...document.querySelectorAll('#bay .set .row')].map((r) => { const b = r.querySelector('[data-toggle]'); return b ? [b.dataset.toggle, r.querySelector('.rn2').textContent, r.querySelector('.rd').textContent, b.classList.contains('on'), b.disabled] : null; }).filter(Boolean)`);
  const row = async (k) => (await rows()).find((r) => r[0] === k) || null;
  const settings = () => cdp.ev(`(Bay.show('settings'), true)`);
  try {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: WEB_PUSH });
    TZ = await cdp.ev('Intl.DateTimeFormat().resolvedOptions().timeZone');
    await stubSocket(cdp);
    await cdp.ev(TOASTS);

    await t('c19 the bell asks first, with the exact words', async () => {
      // Before any answer: no row, both off, Quiet at night on.
      assert.deepEqual(await cdp.ev('JSON.parse(JSON.stringify(window.CC_PUSH))'), { row: false, nudges: false, wb: false, quiet: true, tz: null });
      await inject(cdp, [STATE()]);
      await home();
      assert.deepEqual(await bell(), { on: false, pressed: 'false' }, 'the bell is filled before any alert is on');
      await click(TIMER);
      assert.deepEqual(await sheet(), { title: 'World Boss alerts', text: [TEXT, QUIET_LINE], buttons: ['Turn on', 'Not now'], role: 'dialog', modal: 'true', focus: 'Turn on', bayInert: true });
      assert.equal(await cdp.ev('window.__perm.asks'), 0, 'the permission was asked for before Turn on');
      await click('.wba [data-k=no]');
      assert.equal(await sheet(), null, 'Not now left the sheet up');
      assert.equal(await cdp.ev(`$('bay').inert`), false);
      // Escape is Not now too, and a tap outside the box.
      await click(TIMER);
      await cdp.ev(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
      assert.equal(await sheet(), null, 'Escape left the sheet up');
      await click(TIMER);
      await click('.wba');
      assert.equal(await sheet(), null, 'a tap outside left the sheet up');
      await sleep(300);
      assert.deepEqual(await sent('pushSub'), [], 'Not now subscribed');
      assert.equal(await cdp.ev('window.__perm.asks'), 0, 'Not now asked for the permission');
    });

    await t('c19 turning World Boss alerts on', async () => {
      await clearTx();
      await askOn();
      const f = await waitSent('pushSub', 'Turn on');
      assert.equal(await cdp.ev('window.__perm.asks'), 1);
      // Only the kind turned on (final review X-1): the server keeps the other
      // as the stored row has it, and Quiet at night too until the row is read.
      assert.deepEqual(f.kinds, { wb: true });
      assert.equal(f.tz, TZ);
      assert.equal('quiet' in f, false, 'a Turn on before the read-back sent Quiet at night');
      assert.equal(f.sub.endpoint, ENDPOINT);
      assert.equal(await cdp.ev('window.__push.made'), 1, 'no subscription was made');
      assert.deepEqual(await bell(), { on: false, pressed: 'false' }, 'the bell filled before the server took it');
      await inject(cdp, [{ type: 'wbPushOk' }]);
      await waitToast(ON);
      assert.deepEqual(await bell(), { on: true, pressed: 'true' }, 'the bell did not fill');
      assert.equal(await cdp.ev(`getComputedStyle(document.querySelector(${JSON.stringify(TIMER + ' .bell .bb')})).fill`), 'url("#wbtBellLit")');
      assert.equal(await cdp.ev(`!!document.querySelector('#wbtBellLit')`), true, 'the lit gradient is not in the page');
      // It rings once (a swing from its hanger), then hangs still.
      const swing = () => cdp.ev(`document.querySelector(${JSON.stringify(TIMER + ' .bell .bsw')}).getAttribute('transform')`);
      await sleep(120);
      assert.match(String(await swing()), /^rotate\(-?[0-9.]+ 12 2\.6\)$/, 'the bell did not ring');
      await sleep(1100);
      assert.equal(await swing(), null, 'the bell kept swinging');
      // Under reduced motion it fills without ringing.
      const motion = await cdp.ev('MOTION_OK');
      try {
        await cdp.ev('(MOTION_OK = false, true)');
        await inject(cdp, [ROW({ wb: false })]);
        await askOn();
        await waitSent('pushSub', 'Turn on, calm', 2);
        await inject(cdp, [{ type: 'wbPushOk' }]);
        assert.deepEqual(await bell(), { on: true, pressed: 'true' });
        for (let i = 0; i < 5; i++) { assert.equal(await swing(), null, 'the bell rang under reduced motion'); await sleep(60); }
      } finally { await cdp.ev(`(MOTION_OK = ${JSON.stringify(motion)}, true)`); }
      await settings();
      assert.deepEqual(await row('wbAlerts'), [...WB_ROW, true, false]);
    });

    await t('c19 refusals', async () => {
      await inject(cdp, [ROW({ row: false, tz: null })]);
      await home();
      assert.deepEqual(await bell(), { on: false, pressed: 'false' });
      await cdp.ev(`(window.__perm.now = 'default', window.__perm.answer = 'denied', true)`);
      await clearTx();
      await askOn();
      await waitToast(REFUSED);
      assert.deepEqual(await sent('pushSub'), [], 'a refusal subscribed');
      assert.deepEqual(await bell(), { on: false, pressed: 'false' }, 'the bell filled on a refusal');
      // No Push on this browser: no prompt at all.
      const asks = await cdp.ev('window.__perm.asks');
      await cdp.ev(`(window.__perm.answer = 'granted', delete window.PushManager, true)`);
      await askOn();
      await waitToast(NEED);
      assert.equal(await cdp.ev('window.__perm.asks'), asks, 'a browser without Push was prompted');
      assert.deepEqual(await sent('pushSub'), []);
      await cdp.ev(`(window.PushManager = window.__PushManager, true)`);
      await settings();
      assert.deepEqual(await row('wbAlerts'), [...WB_ROW, false, false], 'the switch did not stay off');
    });

    await t('c19 the switches show the server\'s row', async () => {
      await home();
      await clearTx();
      await settings();
      // Opening Bay controls reads this device's row back, by its endpoint.
      assert.deepEqual(await waitSent('pushPrefs', 'opening Bay controls'), { type: 'pushPrefs', endpoint: ENDPOINT });
      await inject(cdp, [ROW({ nudges: false, wb: true, quiet: false })]);
      const r = await rows();
      assert.deepEqual(r.find((x) => x[0] === 'notify'), [...NUDGES_ROW, false, false]);
      assert.deepEqual(r.find((x) => x[0] === 'wbAlerts'), [...WB_ROW, true, false]);
      assert.deepEqual(r.find((x) => x[0] === 'wbQuiet'), [...QUIET_ROW, false, false]);
      // In that order, under Nudges.
      assert.deepEqual(r.map((x) => x[0]).slice(-3), ['notify', 'wbAlerts', 'wbQuiet']);
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      assert.deepEqual(await row('notify'), [...NUDGES_ROW, true, false], 'Nudges does not show the row');
      // The World Boss off (or its migration missing): both rows go.
      await inject(cdp, [ROW({ nudges: false, wb: true }), STATE({ on: false, next: null })]);
      assert.equal(await row('wbAlerts'), null, 'the World Boss alerts row stayed with the World Boss off');
      assert.equal(await row('wbQuiet'), null, 'the Quiet at night row stayed with the World Boss off');
      await inject(cdp, [STATE()]);
      assert.deepEqual(await row('wbAlerts'), [...WB_ROW, true, false]);
    });

    await t('c19 Quiet at night is on by default and only shown while alerts are on', async () => {
      await inject(cdp, [ROW({ wb: false })]);
      assert.equal(await row('wbQuiet'), null, 'Quiet at night shows with alerts off');
      const { quiet, ...noQuiet } = ROW({ wb: true });
      await inject(cdp, [noQuiet]);
      assert.deepEqual(await row('wbQuiet'), [...QUIET_ROW, true, false], 'Quiet at night is not on by default');
      await clearTx();
      await click('#bay [data-toggle=wbQuiet]');
      assert.deepEqual(await waitSent('pushPrefs', 'Quiet at night off'), { type: 'pushPrefs', endpoint: ENDPOINT, quiet: false });
      assert.deepEqual(await row('wbQuiet'), [...QUIET_ROW, false, false]);
      await inject(cdp, [ROW({ wb: true, quiet: false })]);
      await clearTx();
      await click('#bay [data-toggle=wbQuiet]');
      assert.deepEqual(await waitSent('pushPrefs', 'Quiet at night on'), { type: 'pushPrefs', endpoint: ENDPOINT, quiet: true });
      await inject(cdp, [ROW({ wb: true, quiet: true })]);
      // A refusal puts the switch back.
      await clearTx();
      await click('#bay [data-toggle=wbQuiet]');
      await waitSent('pushPrefs', 'Quiet at night off again');
      await inject(cdp, [{ type: 'pushPrefs', error: 'unavailable' }]);
      assert.deepEqual(await row('wbQuiet'), [...QUIET_ROW, true, false], 'a refused change stayed on the switch');
    });

    await t('c19 turning things off', async () => {
      await inject(cdp, [ROW({ nudges: true, wb: true })]);
      await clearTx();
      const t0 = await cdp.ev('window.__toasts.length');
      await click('#bay [data-toggle=wbAlerts]');
      assert.deepEqual(await waitSent('pushPrefs', 'the row off'), { type: 'pushPrefs', endpoint: ENDPOINT, wb: false });
      assert.deepEqual(await row('wbAlerts'), [...WB_ROW, false, false]);
      assert.equal(await row('wbQuiet'), null);
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      await sleep(200);
      assert.deepEqual(await cdp.ev(`window.__toasts.slice(${t0})`), [], 'the row said something');
      // From the bell: the same frame, and the toast.
      await inject(cdp, [ROW({ nudges: true, wb: true })]);
      await home();
      assert.deepEqual(await bell(), { on: true, pressed: 'true' });
      await clearTx();
      await click(TIMER);
      assert.deepEqual(await waitSent('pushPrefs', 'the bell off'), { type: 'pushPrefs', endpoint: ENDPOINT, wb: false });
      await waitToast(OFF);
      assert.equal(await sheet(), null, 'a tap on a filled bell asked');
      assert.deepEqual(await bell(), { on: false, pressed: 'false' });
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      // Nudges off really is off.
      await settings();
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      await clearTx();
      await click('#bay [data-toggle=notify]');
      assert.deepEqual(await waitSent('pushPrefs', 'Nudges off'), { type: 'pushPrefs', endpoint: ENDPOINT, nudges: false });
      assert.deepEqual(await sent('pushSub'), [], 'Nudges off subscribed');
      assert.deepEqual(await row('notify'), [...NUDGES_ROW, false, false]);
      await inject(cdp, [{ type: 'pushPrefs', row: false, nudges: false, wb: false, quiet: true, tz: null }]);
    });

    await t('c19 before the migration, Nudges is today\'s switch', async () => {
      // The server answers 'unavailable' while its columns are missing (spec
      // 7.6): every push read and write is as today, so the row shows the
      // browser's permission, and a tap asks again (there is no off yet).
      await cdp.ev(`(window.__perm.now = 'granted', true)`);
      await settings();
      await inject(cdp, [{ type: 'pushPrefs', error: 'unavailable' }]);
      assert.deepEqual(await row('notify'), [...NUDGES_ROW, true, false]);
      await clearTx();
      await click('#bay [data-toggle=notify]');
      const f = await waitSent('pushSub', 'Nudges before the migration');
      assert.deepEqual(f.kinds, { nudges: true });
      assert.equal('tz' in f || 'quiet' in f, false, 'a Nudges opt-in sent the time zone or, unread, Quiet at night');
      assert.deepEqual(await sent('pushPrefs'), [], 'a Nudges tap tried to turn them off before the migration');
      const t0 = await cdp.ev('window.__toasts.length');
      await inject(cdp, [{ type: 'pushOk' }, { type: 'pushPrefs', row: false, nudges: false, wb: false, quiet: true, tz: null }]);
      assert.deepEqual(await cdp.ev(`window.__toasts.slice(${t0})`), [NUDGES_ON], 'a Nudges opt-in\'s pushOk did not say Nudges on');
      assert.deepEqual(await row('notify'), [...NUDGES_ROW, false, false]);
    });

    await t('c19 a World Boss opt-in never starts nudges', async () => {
      await cdp.ev(`(window.__perm.now = 'granted', true)`);
      for (const nudges of [true, false]) {
        await inject(cdp, [ROW({ nudges, wb: false, quiet: false })]);
        await home();
        await clearTx();
        await askOn();
        const f = await waitSent('pushSub', 'Turn on, nudges ' + nudges);
        assert.deepEqual(f.kinds, { wb: true }, 'a World Boss opt-in named nudges');
        // A row that has been read back: its Quiet at night goes with it.
        assert.equal(f.quiet, false);
        await inject(cdp, [{ type: 'wbPushOk' }, ROW({ nudges, wb: true, quiet: false })]);
      }
      // And the Nudges opt-in leaves World Boss alerts as the row has them.
      for (const wb of [true, false]) {
        await settings();
        await inject(cdp, [ROW({ nudges: false, wb })]);
        await clearTx();
        await click('#bay [data-toggle=notify]');
        const f = await waitSent('pushSub', 'Nudges on, World Boss alerts ' + wb);
        assert.deepEqual(f.kinds, { nudges: true }, 'a Nudges opt-in named World Boss alerts');
        assert.equal('tz' in f, false, 'a Nudges opt-in sent the time zone (final review R-1)');
        await inject(cdp, [{ type: 'pushOk' }]);
      }
    });

    await t('c19 a changed time zone is sent', async () => {
      await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/London' });
      try {
        assert.equal(await cdp.ev('Intl.DateTimeFormat().resolvedOptions().timeZone'), 'Europe/London');
        await clearTx();
        await inject(cdp, [ROW({ wb: true, tz: 'Australia/Brisbane' })]);
        assert.deepEqual(await waitSent('pushPrefs', 'a reply in another zone'), { type: 'pushPrefs', endpoint: ENDPOINT, tz: 'Europe/London' });
        // Back to the front in the same zone: nothing more.
        await cdp.ev(`(document.dispatchEvent(new Event('visibilitychange')), true)`);
        await sleep(400);
        assert.equal((await sent('pushPrefs')).length, 1, 'the same zone was sent again');
        // The player flew: the next time the page is in front, the new zone goes.
        await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
        await cdp.ev(`(document.dispatchEvent(new Event('visibilitychange')), true)`);
        assert.deepEqual(await waitSent('pushPrefs', 'the page back in a new zone', 2), { type: 'pushPrefs', endpoint: ENDPOINT, tz: 'Asia/Tokyo' });
        await inject(cdp, [ROW({ wb: true, tz: 'Asia/Tokyo' })]);
        await sleep(300);
        assert.equal((await sent('pushPrefs')).length, 2, 'the stored zone was sent again');
        // A row without World Boss alerts keeps no zone (final review R-1), so
        // none is sent for it: not on the answer, not back at the front.
        await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
        await inject(cdp, [ROW({ nudges: true, wb: false, tz: null })]);
        await cdp.ev(`(document.dispatchEvent(new Event('visibilitychange')), true)`);
        await sleep(400);
        assert.equal((await sent('pushPrefs')).length, 2, 'a nudges-only row was sent the phone\'s zone');
      } finally {
        await cdp.send('Emulation.setTimezoneOverride', { timezoneId: '' });
      }
    });

    await t('c19 a lost launch read-back is asked again (final review X-1)', async () => {
      await cdp.ev('(pushReadSent = false, pushReadWs = null, true)');
      await clearTx();
      // Not sent: the socket is not open when the World Boss state comes.
      await cdp.ev('(window.__wsOpen = S.ws, S.ws = { readyState: 3, send() {} }, true)');
      await inject(cdp, [STATE()]);
      await sleep(300);
      await cdp.ev('(S.ws = window.__wsOpen, true)');
      assert.deepEqual(await sent('pushPrefs'), [], 'a read went out on a socket that was not open');
      await inject(cdp, [STATE()]);
      assert.deepEqual(await waitSent('pushPrefs', 'the next state, on an open socket'), { type: 'pushPrefs', endpoint: ENDPOINT });
      // Sent, then its socket closed before the answer: the new socket's state asks again.
      await cdp.ev('(S.ws = { readyState: 1, send(s) { window.__tx.push(JSON.parse(s)); } }, true)');
      await inject(cdp, [STATE()]);
      assert.deepEqual(await waitSent('pushPrefs', 'the state on a new socket', 2), { type: 'pushPrefs', endpoint: ENDPOINT });
      // Answered: never again.
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      await inject(cdp, [STATE()]);
      await sleep(300);
      assert.equal((await sent('pushPrefs')).length, 2, 'an answered read-back was asked again');
    });

    await t('c19 a World Boss Turn on never says Nudges on, and says when it is not answered (final review C-2)', async () => {
      const swing = () => cdp.ev(`document.querySelector(${JSON.stringify(TIMER + ' .bell .bsw')}).getAttribute('transform')`);
      const toastsFrom = async (n) => cdp.ev(`window.__toasts.slice(${n})`);
      await cdp.ev(`(window.__perm.now = 'granted', true)`);
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      await home();
      await clearTx();
      const t0 = await cdp.ev('window.__toasts.length');
      await askOn();
      await waitSent('pushSub', 'Turn on');
      // A pushOk while it waits (as an engine that took nudges with it would
      // answer): no Nudges consent line, only the World Boss one.
      await inject(cdp, [{ type: 'pushOk' }, { type: 'wbPushOk' }]);
      await waitToast(ON);
      assert.deepEqual(await toastsFrom(t0), [ON], 'a World Boss Turn on said Nudges on');
      await sleep(1100);   // that Turn on's ring, over
      // With a Nudges opt-in of this page waiting too, its pushOk is that one's: said.
      const t1 = await cdp.ev('window.__toasts.length');
      await cdp.ev('(wbAsking = true, nudgesAsking = true, true)');
      await inject(cdp, [{ type: 'pushOk' }]);
      await cdp.ev('(wbAsking = false, true)');
      assert.deepEqual(await toastsFrom(t1), [NUDGES_ON], 'a Nudges opt-in\'s pushOk was not said beside a World Boss Turn on');
      // Never answered: after 15 s the failure line, the wait over, the ring off.
      await inject(cdp, [ROW({ nudges: true, wb: false })]);
      await home();
      await cdp.ev(`(() => { const real = window.setTimeout; window.__realSetTimeout = real; window.__askTimers = [];
        window.setTimeout = function (fn, ms, ...a) { if (ms === 15000) { window.__askTimers.push(fn); return 0; } return real.call(window, fn, ms, ...a); }; return true; })()`);
      let t2;
      try {
        await clearTx();
        t2 = await cdp.ev('window.__toasts.length');
        await askOn();
        await waitSent('pushSub', 'Turn on, never answered');
        assert.equal(await cdp.ev('window.__askTimers.length'), 1, 'the Turn on set no 15 s wait');
      } finally { await cdp.ev('(window.setTimeout = window.__realSetTimeout, true)'); }
      assert.deepEqual(await toastsFrom(t2), [], 'something was said before the wait was over');
      await cdp.ev('(window.__askTimers[0](), true)');
      await waitToast(FAILED);
      assert.deepEqual(await toastsFrom(t2), [FAILED]);
      assert.equal(await cdp.ev('wbAsking'), false, 'still waiting for a wbPushOk');
      // A later read-back that finds alerts on fills the bell without ringing it.
      assert.equal(await swing(), null, 'the bell was still swinging from the first Turn on');
      await inject(cdp, [ROW({ nudges: true, wb: true })]);
      assert.deepEqual(await bell(), { on: true, pressed: 'true' });
      for (let i = 0; i < 6; i++) { assert.equal(await swing(), null, 'the bell rang for a read-back after a Turn on that failed'); await sleep(60); }
      // And a late wbPushOk is not this tap's answer: nothing said.
      const t3 = await cdp.ev('window.__toasts.length');
      await inject(cdp, [{ type: 'wbPushOk' }]);
      await sleep(200);
      assert.deepEqual(await toastsFrom(t3), [], 'a late wbPushOk was said');
    });

    // QUIET AT NIGHT GOES ONLY ONCE THE SERVER HAS ANSWERED IT (S29 review;
    // ruling C10-N44). An ack (pushOk, wbPushOk) says the server took a kind;
    // it says nothing of the row's Quiet at night, so a pushSub after one
    // still carries none, and the server keeps the stored value (wb_push).
    // Each case is a fresh page, nothing read back on it yet, on a browser
    // that subscribed before (the device has a stored row).
    const freshWeb = async () => {
      await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: WEB_PUSH });
      await stubSocket(cdp);
      await cdp.ev(TOASTS);
      await cdp.ev(`(window.__perm.now = 'granted', true)`);
      await cdp.ev('navigator.serviceWorker.getRegistration().then((r) => r.pushManager.subscribe({})).then(() => true)');
    };
    // The lobby's 'Nudge me when they join' is #notifyBtn's own handler (data-old).
    const nudgeTap = () => cdp.ev(`($('notifyBtn').click(), true)`);
    await t('c19 an ack never makes Quiet at night known: a second Nudges opt-in sends none (S29 review; ruling C10-N44)', async () => {
      await freshWeb();
      // The reviewer's scenario A: the World Boss off, so no read-back. (The
      // row stored for this device is {nudges: true, wb_alerts: true, quiet: false}.)
      await inject(cdp, [STATE({ on: false, next: null })]);
      await sleep(300);
      assert.deepEqual(await sent('pushPrefs'), [], 'a read-back went out with the World Boss off');
      for (const n of [1, 2]) {
        await nudgeTap();
        const f = await waitSent('pushSub', 'Nudges opt-in ' + n, n);
        assert.deepEqual(f.kinds, { nudges: true });
        assert.equal('quiet' in f, false, 'Nudges opt-in ' + n + ' sent Quiet at night with nothing read back (' + JSON.stringify(f.quiet) + ')');
        await inject(cdp, [{ type: 'pushOk' }]);
        await waitToast(NUDGES_ON);
      }
      assert.equal(await cdp.ev('window.CC_PUSH.row'), true, 'pushOk no longer says the device has a row');
    });

    await t('c19 nor does a World Boss Turn on\'s wbPushOk, nor a read that comes back refused (S29 review; ruling C10-N44)', async () => {
      await freshWeb();
      await inject(cdp, [STATE()]);
      await waitSent('pushPrefs', 'the launch read-back');
      // That read is never answered.
      await home();
      await askOn();
      const f = await waitSent('pushSub', 'Turn on');
      assert.deepEqual([f.kinds, 'quiet' in f], [{ wb: true }, false]);
      await inject(cdp, [{ type: 'wbPushOk' }]);
      await waitToast(ON);
      await nudgeTap();
      const g = await waitSent('pushSub', 'a Nudges opt-in after wbPushOk', 2);
      assert.deepEqual(g.kinds, { nudges: true });
      assert.equal('quiet' in g, false, 'a Nudges opt-in after wbPushOk sent Quiet at night (' + JSON.stringify(g.quiet) + ')');
      await inject(cdp, [{ type: 'pushOk' }]);
      // The read answered with an error: still nothing known.
      await inject(cdp, [{ type: 'pushPrefs', error: 'unavailable' }]);
      await nudgeTap();
      const h = await waitSent('pushSub', 'a Nudges opt-in after a refused read', 3);
      assert.equal('quiet' in h, false, 'a Nudges opt-in after a refused read sent Quiet at night (' + JSON.stringify(h.quiet) + ')');
      await inject(cdp, [{ type: 'pushOk' }]);
    });

    await t('c19 once the server has answered it, Quiet at night goes with every opt-in (ruling C10-N44)', async () => {
      await freshWeb();
      await inject(cdp, [STATE()]);
      await waitSent('pushPrefs', 'the launch read-back');
      // The launch read-back's answer: Quiet at night off.
      await inject(cdp, [ROW({ nudges: false, wb: true, quiet: false })]);
      await nudgeTap();
      const f = await waitSent('pushSub', 'a Nudges opt-in after the read-back');
      assert.deepEqual([f.kinds, f.quiet], [{ nudges: true }, false], 'the read-back\'s Quiet at night off did not go');
      await inject(cdp, [{ type: 'pushOk' }]);
      // An ack after it changes nothing: still the answered value.
      await nudgeTap();
      assert.equal((await waitSent('pushSub', 'a second Nudges opt-in', 2)).quiet, false, 'an ack lost the answered Quiet at night');
      await inject(cdp, [{ type: 'pushOk' }]);
      // The answer to the player's own switch: Quiet at night on.
      await clearTx();
      await settings();
      await waitSent('pushPrefs', 'opening Bay controls');
      await inject(cdp, [ROW({ nudges: true, wb: true, quiet: false })]);
      await clearTx();
      await click('#bay [data-toggle=wbQuiet]');
      assert.deepEqual(await waitSent('pushPrefs', 'Quiet at night on'), { type: 'pushPrefs', endpoint: ENDPOINT, quiet: true });
      await inject(cdp, [ROW({ nudges: true, wb: true, quiet: true })]);
      await nudgeTap();
      assert.equal((await waitSent('pushSub', 'a Nudges opt-in after the switch')).quiet, true, 'the switch\'s answered Quiet at night on did not go');
      await inject(cdp, [{ type: 'pushOk' }]);
    });

    await t('c19 the app asks its push plugin, and reads back with its token', async () => {
      await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: NATIVE });
      assert.equal(await cdp.ev(`IS_NATIVE === true && /^ws:\\/\\/127\\.0\\.0\\.1:/.test(S.ws.url)`), true, 'not a native page on this suite\'s server');
      await stubSocket(cdp);
      await cdp.ev(TOASTS);
      // At launch, the first state that says the World Boss is on reads the
      // row back by the token register() hands back; permission is already
      // granted, so nothing is asked.
      await inject(cdp, [STATE()]);
      assert.deepEqual(await waitSent('pushPrefs', 'the launch read-back'), { type: 'pushPrefs', token: 'c19-native-token' });
      assert.equal((await cdp.ev('window.__cap.calls')).includes('requestPermissions'), false, 'the read-back asked for the permission');
      await inject(cdp, [ROW({ row: false, tz: null }), STATE()]);
      assert.equal((await sent('pushPrefs')).length, 1, 'a second state read the row back again');
      await cdp.ev(`(window.__cap.perm = 'prompt', window.__cap.answer = 'denied', true)`);
      await home();
      await clearTx();
      await askOn();
      await waitToast(REFUSED);
      assert.deepEqual(await sent('pushSub'), []);
      await cdp.ev(`(window.__cap.perm = 'prompt', window.__cap.answer = 'granted', true)`);
      await askOn();
      const f = await waitSent('pushSub', 'the app turned on');
      assert.deepEqual([f.sub, f.kinds, f.tz, 'quiet' in f], [{ platform: 'android', token: 'c19-native-token' }, { wb: true }, TZ, false]);
      // One tap listener, after every register().
      assert.equal((await cdp.ev('window.__cap.calls')).filter((c) => c === 'addListener:pushNotificationActionPerformed').length >= 1, true);
      await inject(cdp, [{ type: 'wbPushOk' }]);
      await waitToast(ON);
      assert.deepEqual(await bell(), { on: true, pressed: 'true' });
    });

    await t('c19 the app\'s read-back and a Nudges opt-in share one registration (final review X-2)', async () => {
      // The token comes 300 ms after register(), and the Nudges tap lands
      // while the read-back waits for it.
      await cdp.ev(`(pushKeyHeld = null, window.__cap.perm = 'granted', window.__cap.regDelay = 300, true)`);
      await clearTx();
      const c0 = (await cdp.ev('window.__cap.calls')).length;
      try {
        await cdp.ev('(pushRead(), true)');
        await sleep(60);
        await cdp.ev('(enableNativePings(), true)');
        assert.deepEqual(await waitSent('pushPrefs', 'the read-back beside a Nudges opt-in'), { type: 'pushPrefs', token: 'c19-native-token' });
        const f = await waitSent('pushSub', 'the Nudges opt-in beside a read-back');
        assert.deepEqual([f.sub, f.kinds], [{ platform: 'android', token: 'c19-native-token' }, { nudges: true }]);
        await sleep(500);
        assert.equal((await sent('pushSub')).length, 1, 'one Nudges tap sent more than one pushSub');
        const calls = (await cdp.ev('window.__cap.calls')).slice(c0);
        assert.deepEqual(['removeAllListeners', 'register'].map((k) => calls.filter((c) => c === k).length), [1, 1], 'the two did not share one registration: ' + JSON.stringify(calls));
        assert.equal(calls.filter((c) => c === 'addListener:pushNotificationActionPerformed').length, 1, 'the tap listener was not put back exactly once');
      } finally { await cdp.ev('(window.__cap.regDelay = 0, true)'); }
      await inject(cdp, [{ type: 'pushOk' }, ROW({ nudges: true, wb: true })]);
      await waitToast(NUDGES_ON);
    });

    await t('c19 a phone token that never comes says so once, and Nudges can be asked again (S29 review; ruling C10-N44)', async () => {
      const NOPE = 'Could not enable nudges here';
      const nopes = async (n) => (await cdp.ev(`window.__toasts.slice(${n})`)).filter((x) => x === NOPE).length;
      await cdp.ev(`(pushKeyHeld = null, window.__cap.perm = 'granted', window.__cap.silent = true, true)`);
      await clearTx();
      const t0 = await cdp.ev('window.__toasts.length');
      // The registration's own 15 s wait is caught, to be run when the case
      // says the clock is past it; every other timer runs as it would.
      await cdp.ev(`(() => { const real = window.setTimeout; window.__realSetTimeout = real; window.__regTimers = [];
        window.setTimeout = function (fn, ms, ...a) { if (ms === 15000 && /end\\(null, false\\)/.test(String(fn))) { window.__regTimers.push(fn); return 0; } return real.call(window, fn, ms, ...a); }; return true; })()`);
      try {
        await cdp.ev(`($('notifyBtn').click(), true)`);
        if (!(await cdp.until('window.__regTimers.length >= 1', 8000, 50))) throw new Error('the Nudges tap set no 15 s wait: ' + JSON.stringify(await cdp.ev('window.__cap.calls.slice(-6)')));
      } finally { await cdp.ev('(window.setTimeout = window.__realSetTimeout, true)'); }
      assert.equal(await cdp.ev('window.__regTimers.length'), 1);
      await sleep(200);
      assert.equal(await nopes(t0), 0, 'it said so before the 15 s were over');
      await cdp.ev('(window.__regTimers[0](), true)');
      await waitToast(NOPE);
      await sleep(300);
      assert.equal(await nopes(t0), 1, 'the toast was not shown exactly once');
      assert.deepEqual(await sent('pushSub'), [], 'a pushSub went with no token');
      // The button works again: this time the token comes, and goes.
      await cdp.ev('(window.__cap.silent = false, true)');
      await cdp.ev(`($('notifyBtn').click(), true)`);
      const f = await waitSent('pushSub', 'the second Nudges tap');
      assert.deepEqual([f.sub, f.kinds], [{ platform: 'android', token: 'c19-native-token' }, { nudges: true }]);
      await inject(cdp, [{ type: 'pushOk' }]);
      await waitToast(NUDGES_ON);
      assert.equal(await nopes(t0), 1, 'the second tap said it could not');
    });

    await t('c19 Bay controls still fits with every new row', async () => {
      // The eight home_fit viewports (as block c20's).
      const VIEWS = [
        { name: '667x375', w: 667, h: 375 }, { name: '812x375', w: 812, h: 375 }, { name: '874x402', w: 874, h: 402 },
        { name: '874x402 iPhone 17 safe areas', w: 874, h: 402, css: ':root{--sa-l:62px;--sa-r:62px;--sa-b:21px;--sa-t:0px}' },
        { name: '932x430', w: 932, h: 430 }, { name: '568x320', w: 568, h: 320 }, { name: '1194x834 iPad', w: 1194, h: 834 }, { name: '834x1194 iPad portrait', w: 834, h: 1194 },
      ];
      const GEOM = `(() => {
        const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:' + css; document.body.appendChild(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
        const u = len('calc(var(--u) * 1000)') / 1000;
        const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        const fs = (sel) => [...document.querySelectorAll(sel)].map((e) => parseFloat(getComputedStyle(e).fontSize) / u);
        return { u, stage: box(document.querySelector('#bay .stage')), rows: [...document.querySelectorAll('#bay .set .row')].map(box),
          cols: [...document.querySelectorAll('#bay .set > div')].map((c) => [...c.children].map(box)),
          wbr: [...document.querySelectorAll('#bay .set > div')].findIndex((c) => !!c.querySelector('.wbr')),
          toggles: [...document.querySelectorAll('#bay .set > div:first-child [data-toggle]')].map((b) => b.dataset.toggle),
          rd: fs('#bay .set .row .rd'), rn: fs('#bay .set .row .rn2'),
          cut: [...document.querySelectorAll('#bay .set .row .rd, #bay .set .row .rn2')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent) };
      })()`;
      const worst = [];
      for (const v of VIEWS) {
        await openGame(cdp, srv.port, { w: v.w, h: v.h, dpr: 2, init: WEB_PUSH });
        if (v.css) await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(v.css)}; document.head.appendChild(s); return true; })()`);
        await stubSocket(cdp);
        await cdp.ev(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}'; document.head.appendChild(s); return true; })()`);
        await inject(cdp, [STATE({ dev: { role: 'dev', lv: 2, boss: 'scorpion', arena: 'crystal' } }), ROW({ wb: true })]);
        await settings();
        await sleep(200);
        const V = v.name, e = 0.6;
        const check = (g, what) => {
          for (const r of g.rows) assert.ok(r.t >= g.stage.t - e && r.b <= g.stage.b + e && r.l >= g.stage.l - e && r.r <= g.stage.r + e, V + what + ': a row is outside the page ' + JSON.stringify([r, g.stage]));
          for (const col of g.cols) col.forEach((c, i) => { if (i) assert.ok(c.t >= col[i - 1].b - e, V + what + ': rows overlap'); });
          for (const col of g.cols) for (const c of col) assert.ok(c.b <= g.stage.b + e, V + what + ': a column runs past the page');
          assert.ok(g.cols[0].every((c) => c.r <= g.cols[1][0].l + e), V + what + ': the columns overlap');
          assert.ok(g.rd.every((s) => s >= 12.99) && g.rn.every((s) => s >= 14.99), V + what + ': text under 13u ' + JSON.stringify([g.rd, g.rn]));
          assert.deepEqual(g.cut, [], V + what + ': a line is cut short');
        };
        const g = await cdp.ev(GEOM);
        // Fourteen: the twelve of c20, World Boss alerts and Quiet at night.
        assert.equal(g.rows.length, 14, V + ': the row count (' + g.rows.length + ')');
        assert.deepEqual(g.toggles, ['sound', 'aimGuide', 'motion', 'haptics', 'notify', 'wbAlerts', 'wbQuiet'], V);
        assert.equal(g.wbr, 1, V + ': Arena detail is not in the right column');
        check(g, '');
        worst.push(V + ' ' + Math.round(Math.max(...g.rows.map((r) => r.b)) - g.stage.t) + '/' + Math.round(g.stage.b - g.stage.t));
        // The callsign field open: the right column still ends inside the page.
        await click('#bay [data-cs="open"]');
        await sleep(150);
        check(await cdp.ev(GEOM), ' (callsign open)');
        await click('#bay [data-cs="cancel"]');
        // The sheet: inside the screen, its buttons 44 px tall, its words at
        // least 13u, and at least 12 px on a screen at least 874x402.
        await cdp.ev('(Bay.wbAlertSheet(), true)');
        const sh = await cdp.ev(`(() => { const c = document.querySelector('.wba .wba-c').getBoundingClientRect();
          const px = (sel) => [...document.querySelectorAll(sel)].map((e) => parseFloat(getComputedStyle(e).fontSize));
          return { c: { l: c.left, t: c.top, r: c.right, b: c.bottom }, iw: innerWidth, ih: innerHeight, btn: [...document.querySelectorAll('.wba button')].map((b) => Math.min(b.getBoundingClientRect().height, b.getBoundingClientRect().width)),
            px: px('.wba .wba-t, .wba p, .wba button') }; })()`);
        assert.ok(sh.c.l >= -e && sh.c.t >= -e && sh.c.r <= sh.iw + e && sh.c.b <= sh.ih + e, V + ': the sheet is off the screen ' + JSON.stringify(sh));
        assert.ok(sh.btn.every((h) => h >= 43.99), V + ': a sheet button under 44 px ' + JSON.stringify(sh.btn));
        assert.ok(sh.px.every((p) => p >= 13 * g.u - 0.01), V + ': sheet text under 13u ' + JSON.stringify(sh.px));
        if (Math.max(v.w, v.h) >= 874 && Math.min(v.w, v.h) >= 402) assert.ok(sh.px.every((p) => p >= 11.99), V + ': sheet text under 12 px ' + JSON.stringify(sh.px));
        await click('.wba [data-k=no]');
      }
      console.log('    bottoms: ' + worst.join('; '));
    });

    await t('c19 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

// ---- r8: the iOS app offers both switches (release plan R8) ------------------
// WHY R8 EXISTS. Until build 10 app.js hid #notifyBtn on iOS, and the lobby's
// "Nudge me when they join" button and the Bay controls Nudges row followed it
// (both read the button's hidden class). APNs is live, so from build 10 a page
// posing as the iOS shell must show all three; the store documents say so, and
// house rule 24d fails if the code and the documents disagree.
if (want('r8')) {
  const srv = await startServer();
  const cdp = await openChrome();
  try {
    // The shell's own stand-ins, as c19 builds them: CC_SERVER pinned null so
    // config.js cannot aim the socket at the production host, and the plugin
    // answering nothing (no prompt is under test here).
    await openGame(cdp, srv.port, { init: `(() => {
      Object.defineProperty(window, 'CC_SERVER', { get: () => null, set: () => {}, configurable: false });
      const Push = { addListener() { return { remove: async () => {} }; }, removeAllListeners: async () => {}, checkPermissions: async () => ({ receive: 'prompt' }), requestPermissions: async () => ({ receive: 'denied' }), register: async () => {} };
      window.Capacitor = { getPlatform: () => 'ios', isNativePlatform: () => true, Plugins: { PushNotifications: Push } };
    })();` });
    await t('r8 iOS shows the opt-ins', async () => {
      assert.equal(await cdp.ev(`window.Capacitor.getPlatform()`), 'ios');
      assert.equal(await cdp.ev(`$('notifyBtn').classList.contains('hidden')`), false, '#notifyBtn is hidden on iOS');
      await cdp.ev(`(Bay.show('settings'), true)`);
      const row = await cdp.ev(`(() => { const b = document.querySelector('#bay .set [data-toggle="notify"]'); const r = b && b.closest('.row'); return r ? { n: r.querySelector('.rn2').textContent, d: r.querySelector('.rd').textContent, off: b.disabled } : null; })()`);
      assert.ok(row, 'no Nudges row');
      assert.deepEqual([row.n, row.d, row.off], ['Nudges', 'Your turn, and squad invites from friends', false]);
      await cdp.ev(`(handle({ type: 'created', code: 'R8AA' }), handle({ type: 'room', players: [] }), true)`).catch(() => {});
      await cdp.ev(`(Bay.show('lobby'), true)`);
      const lob = await cdp.ev(`(() => { const b = document.querySelector('#bay [data-old="notifyBtn"]'); return b ? { t: b.textContent, hidden: b.classList.contains('hidden') } : null; })()`);
      assert.ok(lob, 'the lobby has no nudge button');
      assert.equal(lob.t, 'Nudge me when they join');
      // Spec 8.3, its iOS line: the lobby button is unhidden on iOS from build 10.
      assert.equal(lob.hidden, false, 'the lobby\'s nudge button is hidden on iOS');
    });
    await t('r8 no page errors', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
