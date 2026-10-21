// The golden record for game-core's World Boss options (Plan S, task S1).
//
// Build 10 teaches public/game-core.js the options the World Boss fight needs
// (spec 5.7): the arena's gravity, gravity wells, the world's bounds, an
// interceptor, air bursts with no crater, a per-projectile end and an exported
// crater function. Every one is off by default, and off has to mean that the
// duel, the free-for-all, Boss Fight, Aliens and Golf simulate exactly as they
// did, to the byte: offline play and every client's replay run this same file,
// so a drift here changes where a shell lands in every mode at once.
//
// This tool writes that record: one SHA-256 of simulateShot's JSON for every
// weapon over a fixed grid of shots. It was run once, against the base commit,
// before game-core.js changed (test/fixtures/game-core-golden.json), and
// test/game_core_wb.mjs recomputes the same grid against the file as it is
// now and compares every key.
//
//   node tools/worldboss/core-golden.mjs <out.json>
//
// The grid: generateTerrain(4242, 2, 'alpine') and its two spawned tanks; each
// weapon at angles 20, 45 and 80, powers 40 and 100, facing -1 and 1, fired by
// either tank. That is 24 shots a weapon, keyed "<weapon>|<angle>|<power>|<dir>|<by>".
// Each shot gets its own copy of the terrain and the tanks, because
// simulateShot digs the terrain and settles the tanks it is handed.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { WEAPONS, LAVA_Y, generateTerrain, spawnTanks, simulateShot } from '../../public/game-core.js';

export const ANGLES = [20, 45, 80];
export const POWERS = [40, 100];
export const DIRS = [-1, 1];
export const BYS = [0, 1];

// `extra` is merged into every shot's state. The record itself is made with
// none; the test also passes the options spelled out at their defaults, to
// prove that saying "1, none, the usual world" is the same as saying nothing.
export function goldenHashes(extra = {}) {
  const terrain = generateTerrain(4242, 2, 'alpine');
  const tanks = spawnTanks(terrain, 4242, 2);
  const out = {};
  for (const w of WEAPONS) for (const angle of ANGLES) for (const power of POWERS) for (const dir of DIRS) for (const by of BYS) {
    const state = { terrain: terrain.slice(), tanks: structuredClone(tanks), lavaY: LAVA_Y, ...extra };
    const result = simulateShot(state, { by, weapon: w.id, angle, power, dir });
    out[`${w.id}|${angle}|${power}|${dir}|${by}`] = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  }
  return out;
}

// The command line runs only when this file is the program, so the test can
// import goldenHashes() without writing anything.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2];
  if (!out) {
    console.error('usage: node tools/worldboss/core-golden.mjs <out.json>');
    process.exit(2);
  }
  const hashes = goldenHashes();
  writeFileSync(out, JSON.stringify(hashes, null, 2) + '\n');
  console.log(`core-golden: ${Object.keys(hashes).length} keys written to ${out}`);
}
