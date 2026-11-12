// The cinematics' zoom floor, measured again from the game's own boss modules
// (Plan C task C10): prints
//
//   Z_MIN <value> <boss> <kind> <view>
//
// first, then every zoom it measured, one a line. test/wb_render.mjs block c10
// holds the first line to Z_MIN in public/wb/wb-camera.js (0.3909, which C8
// took from the approved test/fixtures/wb-approved/wb-cam-data.json zMin), so a
// port that makes any boss bigger on screen than the owner approved, or any
// cinema framing tighter than that floor, fails the day it lands.
//
//   node tools/worldboss/zmin.mjs     exit 0 when the measured floor is Z_MIN, else 1
//
// WHAT IS MEASURED, exactly as Plan P's measure.mjs measured the approved
// modules (its RIG wiring: the boss's own arena as the backdrop, the approved
// options, the #05070f frame, normal motion), at both approved frames
// (518.095 x 238.3, the dock open, and 874 x 402):
//   mega     the median over the mega view's loop at 10 Hz of a frame's zoom,
//            a frame's zoom being the median on-screen height of the tanks it
//            draws (WB_drawTank wrapped: r x WB_TANK_INFO.heightPerR x the
//            transform's scale) over U = min(0.08 fh, 0.0368 fw);
//   fusion   the smallest such zoom over the fusion at t = 0..6 s, step 0.1;
// and, from the modules' own reach (animBounds), the camera's boss framing
// (wb-camera.js bossFraming, the framing the game gives the entrance, the
// finale and the escape) for each kind, size (S, M, L, and the mega form) and
// the views 750 x 238, 874 x 402 and 667 x 375, on the boss's ground point
// (x01 0.5 on its arena's ground), with no floor (zMin 0): the zoom the boss
// needs to be seen whole. Zooms are rounded to 4 dp; Z_MIN is the smallest of
// them all (the first one found on a tie, in the order above).
//
// The game modules are loaded by URL into test/fixtures/wb-page.mjs's art page
// on a local server, with the frozen hand-off's tank.js (the demo tanks the
// scenes draw); Chrome resolves no host but this machine (house rule 25).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Z_MIN, bossFraming } from '../../public/wb/wb-camera.js';
import { groundY01 } from '../../public/wb/arena-ground.js';
import { ROOT, startServer, openChrome, artHarness } from '../../test/fixtures/wb-page.mjs';

export const IDS = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
const FRAMES = [[518.095, 238.3], [874, 402]], fkey = (f) => `${Math.round(f[0])}x${Math.round(f[1])}`;
const VIEWS = [[750, 238], [874, 402], [667, 375]];
const STEP = 0.1;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const median = (a) => { const b = a.slice().sort((p, q) => p - q), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };

// window.ZM, sent as source text: the approved RIG wiring (rig.js's approved(), boss(), fusion()) on
// the game's modules, and the tank-height recorder
function pageLib() {
  const cv = document.createElement('canvas');
  const BG = '#05070f';
  const start = (w, h) => { cv.width = Math.round(w); cv.height = Math.round(h); const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = BG; g.fillRect(0, 0, w, h); return g; };
  const PHASE_OF = { p1: 1, p2: 2, p3: 3, minion: 2 };
  const FUS = { t: 0 };
  const LEN = (id) => { const L = +window.WB_BOSSES[id].fusionLength; return L > 0 ? L : 6; };
  const fightFor = (view, t) => {
    const fu = view === 'fusion';
    return { phase: PHASE_OF[view] || 1, mega: view === 'mega' || fu, fusion: fu ? FUS.t : null, events: fu && isFinite(t) ? [{ kind: 'fusion', x01: 0.5, y01: 0.5, at: t - FUS.t }] : [] };
  };
  const approved = (id, view) => {
    const A = window.WB_ARENAS[window.WB_BOSSES[id].arena];
    const ao = (info, t) => Object.assign({ reduced: false, craters: [], dark: (info && info.dark) || 0, lights: (info && info.lights) || null, cam: (info && info.cam) || null, behind: (info && info.behind) || null }, fightFor(view, t));
    return { reduced: false, ground: A.ground, darkByBackdrop: true, arenaCam: true, backdrop: (ctx, w, h, t, info) => A.draw(ctx, w, h, t, ao(info, t)), front: A.drawFront ? (ctx, w, h, t, info) => A.drawFront(ctx, w, h, t, ao(info, t)) : null };
  };
  const HPR = window.WB_TANK_INFO.heightPerR, orig = window.WB_drawTank;
  let rec = null;
  window.WB_drawTank = function (ctx, x, gy, r) {
    if (rec) { const T = ctx.getTransform(); rec.push(r * HPR * Math.sqrt(Math.abs(T.a * T.d - T.b * T.c))); }
    return orig.apply(this, arguments);
  };
  const median = (a) => { const b = a.slice().sort((p, q) => p - q), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
  const ZM = { HPR };
  ZM.loop = (id) => { const L = +window.WB_BOSSES[id].loops.mega; return L > 0 ? L : 12; };
  ZM.zooms = (id, kind, fw, fh, ts) => {
    const B = window.WB_BOSSES[id], U = Math.min(0.08 * fh, 0.0368 * fw);
    return ts.map((t) => {
      let got;
      rec = [];
      try {
        if (kind === 'mega') { const g = start(fw, fh); g.save(); try { B.scene(g, fw, fh, t, 'mega', approved(id, 'mega')); } finally { g.restore(); } }
        else { FUS.t = Math.max(0, Math.min(LEN(id), t)); const g = start(fw, fh); g.save(); try { B.fusion(g, fw, fh, FUS.t, approved(id, 'fusion')); } finally { g.restore(); } }
      } finally { got = rec; rec = null; }
      return { t, n: got.length, z: got.length ? median(got) / U : null };
    });
  };
  ZM.cine = (id, kinds, sizes) => {
    const B = window.WB_BOSSES[id], out = {};
    for (const kind of kinds) for (const z of sizes) out[kind + '|' + z] = z === 'mega' ? B.animBounds(kind, 'L', true) : B.animBounds(kind, z, false);
    return out;
  };
  ZM.fit = (vw, vh) => { const F = window.WB_GEOM.fitFrame(vw, vh); return { fw: F.fw, fh: F.fh, U: F.U }; };
  window.ZM = ZM;
  return typeof orig === 'function' && HPR === 1.59;
}

export async function measure() {
  const srv = await startServer(), cdp = await openChrome();
  const rows = [];
  try {
    await artHarness(cdp, srv.port, { w: 1200, h: 800, bosses: IDS, tank: true });
    if (!(await cdp.ev(`(${pageLib.toString()})()`))) throw new Error('zmin: no WB_drawTank to wrap, or WB_TANK_INFO.heightPerR is not 1.59');
    const ticks = (n) => [...Array(n)].map((_, i) => +(i * STEP).toFixed(6));
    for (const id of IDS) {
      const loop = await cdp.ev(`ZM.loop(${JSON.stringify(id)})`);
      for (const f of FRAMES) {
        const mz = await cdp.ev(`ZM.zooms(${JSON.stringify(id)}, 'mega', ${f[0]}, ${f[1]}, ${JSON.stringify(ticks(Math.round(loop / STEP)))})`);
        const mv = mz.filter((r) => r.z != null);
        if (mv.length <= mz.length / 2) throw new Error(`zmin: ${id} ${fkey(f)}: the mega view draws tanks in only ${mv.length} of ${mz.length} frames`);
        rows.push({ id, kind: 'mega', view: fkey(f), z: r4(median(mv.map((r) => r.z))) });
      }
      for (const f of FRAMES) {
        const fz = await cdp.ev(`ZM.zooms(${JSON.stringify(id)}, 'fusion', ${f[0]}, ${f[1]}, ${JSON.stringify(ticks(61))})`);
        const fv = fz.filter((r) => r.z != null);
        if (fv.length <= fz.length / 2) throw new Error(`zmin: ${id} ${fkey(f)}: the fusion draws tanks in only ${fv.length} of ${fz.length} frames`);
        const lo = fv.reduce((a, r) => (r.z < a.z ? r : a));
        rows.push({ id, kind: 'fusion', view: fkey(f), z: r4(lo.z), at: lo.t });
      }
    }
    // the cinema framings from the modules' reach
    const fits = {};
    for (const [vw, vh] of VIEWS) fits[vw + 'x' + vh] = await cdp.ev(`ZM.fit(${vw}, ${vh})`);
    for (const id of IDS) {
      const arena = await cdp.ev(`window.WB_BOSSES[${JSON.stringify(id)}].arena`);
      const bounds = await cdp.ev(`ZM.cine(${JSON.stringify(id)}, ['entrance', 'finale', 'escape'], ['S', 'M', 'L', 'mega'])`);
      for (const [key, b] of Object.entries(bounds)) {
        const [kind, size] = key.split('|');
        if (!b || ![b.l, b.r, b.top].every(Number.isFinite)) throw new Error(`zmin: ${id} animBounds(${kind}, ${size}) is ${JSON.stringify(b)}`);
        for (const [vw, vh] of VIEWS) {
          const F = fits[vw + 'x' + vh];
          const c = bossFraming({ anchor: { x01: 0.5, y01: groundY01(arena, 0.5) }, bounds: b, fw: F.fw, fh: F.fh, U: F.U, vw, vh, zBase: 1, zMin: 0 });
          rows.push({ id, kind: kind + '-' + size, view: vw + 'x' + vh, z: r4(c.z) });
        }
      }
    }
    if (cdp.errors.length) throw new Error('zmin: page errors: ' + cdp.errors.slice(0, 3).join(' | '));
  } finally { cdp.close(); srv.stop(); }
  let lo = rows[0];
  for (const r of rows) if (r.z < lo.z) lo = r;
  return { lo, rows };
}

const main = async () => {
  const { lo, rows } = await measure();
  console.log(`Z_MIN ${lo.z} ${lo.id} ${lo.kind} ${lo.view}`);
  for (const r of rows) console.log(`  ${r.id} ${r.kind} ${r.view} ${r.z}${r.at != null ? ' (at t ' + r.at + ')' : ''}`);
  const data = JSON.parse(readFileSync(join(ROOT, 'test', 'fixtures', 'wb-approved', 'wb-cam-data.json'), 'utf8'));
  if (lo.z !== Z_MIN || lo.z !== data.zMin) {
    console.error(`zmin: the measured floor ${lo.z} is not Z_MIN ${Z_MIN} (wb-camera.js) / zMin ${data.zMin} (the approved wb-cam-data.json)`);
    return 1;
  }
  return 0;
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (e) => { console.error('zmin: ' + (e && e.message || e)); process.exit(1); });
}
