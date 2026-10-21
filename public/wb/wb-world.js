// The World Boss client's world: its terrain, the dug stretches of a snap and
// the craters (spec 5.7, 5.9, 6.7; Plan C, task C2).
//
// Why the client digs only when the server says so: a shell's crater is dug
// on the server when the shell ARRIVES, in arrival order, and never at fire
// time, because a re-test can still cancel a hit and shells fired later can
// land first (5.7). The client does exactly the same: it digs a crater only
// when an impact frame says a shell arrived, in the order the frames come,
// with the server's own crater call (arena-ground.js digCrater, game-core's
// deform down to the arena's unbreakable floor). The same ground, the same
// craters in the same order and the same function give the same heights, so
// the client's terrain never drifts from the server's, and every shell the
// client simulates over it (6.7) flies over the ground the server used. A
// snap, on join and on resume, rebuilds the whole terrain from the untouched
// ground and the dug stretches the server sent, whatever the client held.
//
// The arena draws its play terrain from this heightmap (its o.surface), and
// re-renders only the columns a crater may have changed: every change bumps
// gen and records the span of columns it touched, and the arena takes the
// spans, merged, once.
//
// What this file must never do: dig a crater from anything but an impact
// frame's crater (never from its own simulation of a shell, never at fire
// time); write to `base` or `guard`, which are the arena's shared untouched
// ground and floor (arena-ground.js caches one copy of each per arena, and
// every world of that arena reads it); read a clock, touch the page, the
// game's state or the network.
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { baseTerrain, digCrater, decodeDug, inGap } from './arena-ground.js';
import { surfaceAt } from '../game-core.js';
import { WB_W } from './wb-const.js';

// World = {arenaId, h, guard, base, gen, dirty}. h is this world's own copy
// of the ground, one Int16 height per world column (y down, as the server's);
// guard and base are the arena's shared floor and untouched ground, read
// only. gen counts the changes to h. dirty holds [x0, x1] spans of columns,
// both ends included, that changed since the arena last took them.
// An unknown arena id throws (baseTerrain's RangeError): there is no ground
// to give it, and a guess would put tanks on ground nobody else sees.
export function createWorld(arenaId) {
  const { terrain, guard } = baseTerrain(arenaId);
  return { arenaId, h: Int16Array.from(terrain), guard, base: terrain, gen: 0, dirty: [] };
}

// A snap's dug stretches (5.9: heights every 4 units wherever the surface
// differs from the untouched ground) over the untouched ground. Every crater
// the client dug before is replaced, and every column is redrawn. The heights
// are written into the same array, so whoever holds world.h sees the new
// ground at once.
export function loadSnapTerrain(world, dug) {
  world.h.set(decodeDug(dug, world.base));
  world.gen++;
  world.dirty = [[0, WB_W]];
}

// One impact frame's crater, [x, y, r, mode], dug exactly as the server dug
// it. Returns the span of columns it may have changed.
export function applyCrater(world, crater) {
  const span = digCrater(world.h, world.guard, crater);
  world.gen++;
  world.dirty.push([span.x0, span.x1]);
  return span;
}

// The ground's height under x: game-core's surfaceAt, the call the server
// stands its tanks on, so a tank sits at the same height on every screen (a
// straight line between columns, held at the world's ends). Inside a Skyline
// roof gap there is no ground at all: Infinity.
export function surfaceY(world, x) {
  return inGap(world.arenaId, x) ? Infinity : surfaceAt(world.h, x);
}

// The spans changed since the last call, sorted and merged (spans that
// overlap or touch become one), and then cleared.
export function takeDirty(world) {
  const spans = world.dirty.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  world.dirty = [];
  const out = [];
  for (const [x0, x1] of spans) {
    const last = out[out.length - 1];
    if (last && x0 <= last[1] + 1) { if (x1 > last[1]) last[1] = x1; } else out.push([x0, x1]);
  }
  return out;
}

// The arena's o.surface: the live heightmap (not a copy), its generation and
// the spans to redraw, which this call takes.
export function toSurface(world) {
  return { h: world.h, gen: world.gen, dirty: takeDirty(world) };
}
