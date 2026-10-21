// The golden ground for the World Boss arenas (Plan S, task S2).
//
// The fight's ground has one source: the owner-approved preview (spec 3.7,
// 5.4; Plan P's R7). Each arena's ground and floor live in the preview's
// arenas.js, and public/wb/arena-ground.js carries the same functions so the
// server and every client stand tanks, dig craters and lose shells into
// Skyline's gaps on exactly the ground the owner approved. This tool samples
// the preview's own functions into a fixture, and test/wb_ground.mjs holds
// arena-ground.js to it at every sample, so the two can never drift apart
// without a red suite.
//
//   node tools/worldboss/ground-golden.mjs <arenas.js> <out.json> [--range <x01a>,<x01b>]
//        [--geom <wb-geom.js>] [--cam <wb-cam-data.js>] [--sha <sha1 of arenas.js>]
//
// The preview's scripts are classic browser scripts, so they run in one
// node:vm context with a bare window, the way the preview's own node checks
// load them (Plan P's loadClassic): what one script puts on window the next
// one sees. From the widened-arena framework on (Plan P's P3) arenas.js reads
// WB_GEOM and WB_CAM_DATA at load, so wb-geom.js and then wb-cam-data.js are
// run first: by default the ones beside arenas.js, or the files --geom and
// --cam name; each only when it exists. The approved copy from before the
// framework reads neither, and loading them first changes none of its values.
//
// The preview is edited in place while the fight is built, so a fixture must
// come from a copy whose content is known: --sha refuses to sample any
// arenas.js but the one with that SHA-1.
//
// The fixture: { <arena>: { k0, ground, floor, slots, gravity } }. ground[i]
// and floor[i] are the arena's values at x01 = k / 1200 for k = k0 + i, from
// k0 = round(x01a * 1200) to round(x01b * 1200). The default range 0,1 is the
// approved frame alone: 1,201 values each, k0 0. Plan C's C8 samples the
// approved hand-off with --range -1.575,2.575 (4,981 values, k0 -1890), once
// the extension ground is approved. slots and gravity are the arena's own.
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STEPS = 1200;                     // samples per frame width

// Runs the scripts in one context, as a page runs its <script> tags, and
// returns that context's global object (window and globalThis alike).
export function loadClassic(files) {
  const sandbox = vm.createContext({});
  sandbox.window = vm.runInContext('globalThis', sandbox);
  for (const f of files) vm.runInContext(readFileSync(f, 'utf8'), sandbox, { filename: f });
  return sandbox;
}

export const sha1 = (file) => createHash('sha1').update(readFileSync(file)).digest('hex');

// The arenas' samples from an already loaded context.
export function sampleArenas(win, x01a = 0, x01b = 1) {
  const arenas = win.WB_ARENAS, order = win.WB_ARENA_ORDER;
  if (!arenas || !order) throw new Error('the script set no WB_ARENAS / WB_ARENA_ORDER');
  const k0 = Math.round(x01a * STEPS), k1 = Math.round(x01b * STEPS);
  if (!(k1 > k0)) throw new Error(`empty range ${x01a},${x01b}`);
  const out = {};
  for (const id of order) {
    const A = arenas[id], ground = [], floor = [];
    for (let k = k0; k <= k1; k++) { ground.push(A.ground(k / STEPS)); floor.push(A.floor(k / STEPS)); }
    out[id] = { k0, ground, floor, slots: Array.from(A.slots), gravity: A.gravity };
  }
  return out;
}

// One arena per key and one array per line: readable, and every number is
// JSON's shortest exact spelling, so the doubles read back unchanged.
export function formatFixture(fx) {
  const ids = Object.keys(fx);
  const body = ids.map((id) => {
    const a = fx[id];
    const fields = ['k0', 'gravity', 'slots', 'ground', 'floor'].map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(a[k])}`);
    return `  ${JSON.stringify(id)}: {\n${fields.join(',\n')}\n  }`;
  });
  return `{\n${body.join(',\n')}\n}\n`;
}

function main(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      if (!['--range', '--geom', '--cam', '--sha'].includes(a) || i + 1 >= argv.length) throw new Error(`unknown or incomplete option ${a}`);
      opt[a.slice(2)] = argv[++i];
    } else pos.push(a);
  }
  if (pos.length !== 2) throw new Error('usage: ground-golden.mjs <arenas.js> <out.json> [--range <x01a>,<x01b>] [--geom <wb-geom.js>] [--cam <wb-cam-data.js>] [--sha <sha1>]');
  const src = resolve(pos[0]), out = resolve(pos[1]);
  let x01a = 0, x01b = 1;
  if (opt.range) {
    const r = opt.range.split(',').map(Number);
    if (r.length !== 2 || !r.every(Number.isFinite)) throw new Error(`--range wants <x01a>,<x01b>, got ${opt.range}`);
    [x01a, x01b] = r;
  }
  const got = sha1(src);
  if (opt.sha && got !== opt.sha.toLowerCase()) throw new Error(`${src} has SHA-1 ${got}, not the ${opt.sha} asked for; nothing written`);
  const geom = opt.geom ? resolve(opt.geom) : join(dirname(src), 'wb-geom.js');
  const cam = opt.cam ? resolve(opt.cam) : join(dirname(src), 'wb-cam-data.js');
  for (const [flag, f] of [['--geom', opt.geom], ['--cam', opt.cam]]) if (f && !existsSync(resolve(f))) throw new Error(`${flag} ${f} does not exist`);
  const files = [geom, cam].filter((f) => existsSync(f)).concat(src);
  const fx = sampleArenas(loadClassic(files), x01a, x01b);
  writeFileSync(out, formatFixture(fx));
  for (const f of files) console.log(`loaded ${sha1(f)}  ${f}`);
  const n = fx[Object.keys(fx)[0]].ground.length;
  console.log(`ground-golden: ${Object.keys(fx).length} arenas x ${n} samples (k0 ${fx[Object.keys(fx)[0]].k0}) written to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`ground-golden: ${e.message}`); process.exit(1); }
}
