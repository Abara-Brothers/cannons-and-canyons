// Seeded random streams for the World Boss (Plan S task S3; spec 4.5).
//
// Everything random in a fight comes from here: which weapon the boss throws,
// at whom, where its markers fall, how the computer tanks aim. A fight is then
// a pure function of its seed, its inputs and the time it is given, so the
// tuning harness can run the same fight again from its seed, the developer
// test arenas behave the same way twice, and a suite can pin what a fight
// does. Nothing in this file reads a clock, waits, or draws an unseeded number
// (test/wb_fight.mjs reads the source to keep it so).
//
// makeRng(seed) -> { next, int, pick, fork }:
//   next()               a number in [0, 1);
//   int(n)               a whole number in [0, n);
//   pick(items, weights) one item, by weight when weights are given;
//   fork(tag)            a stream of its own, named by the tag.
// Each of next, int and pick takes exactly one number from the stream, so
// adding a draw in one place shifts nothing but that stream.
//
// The generator is mulberry32, seeded through splitmix32's mixer: mulberry32
// is small, fast and good enough for a game, and its state is one 32-bit word
// that mixing spreads well. The seed may be any safe integer, a millisecond
// timestamp included: its low and high 32-bit words are both folded in, so
// two seeds that differ only in their high 32 bits still give different
// fights.
//
// fork(tag) depends only on the stream's seed and the tag, never on how many
// numbers the stream has drawn, and draws nothing from it. So fork('atk') is
// the same stream however much else the fight has drawn first, and a change
// to how one part of a fight draws cannot shift another part's numbers. Every
// stream is a different point on mulberry32's one cycle of 2^32 numbers; a
// fight draws far fewer than that, so two streams do not run into each other.

// splitmix32's mixer: one step of splitmix32 from state x. It is a bijection
// on 32-bit words that spreads every input bit across the output.
function mix(x) {
  x = (x + 0x9e3779b9) | 0;
  let z = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}

// A tag's 32-bit hash (FNV-1a over its UTF-16 code units), mixed once more so
// that tags differing in one letter land far apart.
function tagHash(tag) {
  let h = 0x811c9dc5;
  for (let i = 0; i < tag.length; i++) h = Math.imul(h ^ tag.charCodeAt(i), 0x01000193);
  return mix(h >>> 0);
}

// One stream from a 32-bit key: mulberry32 started at the key.
function stream(key) {
  let s = key | 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let z = Math.imul(s ^ (s >>> 15), s | 1);
    z = (z + Math.imul(z ^ (z >>> 7), z | 61)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => {
    if (!(Number.isSafeInteger(n) && n > 0)) throw new RangeError(`rng.int: n must be a whole number above 0, got ${n}`);
    return Math.floor(next() * n);
  };
  const pick = (items, weights) => {
    if (!Array.isArray(items) || !items.length) throw new RangeError('rng.pick: there is nothing to pick from');
    if (weights === undefined) return items[int(items.length)];
    if (!Array.isArray(weights) || weights.length !== items.length) throw new RangeError(`rng.pick: ${items.length} items need ${items.length} weights`);
    let sum = 0;
    for (const w of weights) {
      if (!(Number.isFinite(w) && w >= 0)) throw new RangeError(`rng.pick: a weight must be a number of 0 or more, got ${w}`);
      sum += w;
    }
    if (!(sum > 0)) throw new RangeError('rng.pick: every weight is 0');
    let r = next() * sum;
    for (let i = 0; i < items.length; i++) {
      if (weights[i] > 0 && r < weights[i]) return items[i];
      r -= weights[i];
    }
    // Rounding in the running subtraction can leave r a hair above the last
    // weight; that number belongs to the last item that can be picked.
    for (let i = items.length - 1; i >= 0; i--) if (weights[i] > 0) return items[i];
    return items[items.length - 1]; // unreachable: some weight is above 0
  };
  const fork = (tag) => {
    if (typeof tag !== 'string' || !tag) throw new TypeError('rng.fork: the tag must be a non-empty string');
    return stream(mix((key ^ tagHash(tag)) >>> 0));
  };
  return Object.freeze({ next, int, pick, fork });
}

export function makeRng(seed) {
  if (typeof seed !== 'number') throw new TypeError(`makeRng: the seed must be a number, got ${typeof seed}`);
  if (!Number.isSafeInteger(seed)) throw new RangeError(`makeRng: the seed must be a safe whole number, got ${seed}`);
  const lo = seed >>> 0;
  const hi = Math.floor(seed / 4294967296) >>> 0;
  return stream(mix(lo ^ mix(hi)));
}
