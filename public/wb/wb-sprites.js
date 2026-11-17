// THE TANK SPRITE CACHE (Plan C task C12; spec 6.5, 6.13; house rule 4b).
//
// WHY THIS FILE EXISTS. A World Boss fight shows up to 50 tanks, and the
// only tank there is is the locked drawTank in app.js (the owner's rule: its
// design never changes). Drawing it 50 times a frame costs far more than the
// fight's 0.8 ms for all the tanks, and the camera eases its zoom all the
// time, so a cache keyed by the exact on-screen size would miss for every
// tank on every frame of an ease. So each look of a tank (its skin, the way
// it faces, its aim in 3-degree steps, its damage scorch in steps and its
// on-screen radius in 4% steps) is painted once, by the host's paintTank
// (which calls the unmodified drawTank), into a canvas of its own, and every
// frame draws that canvas with drawImage, scaled from its step's radius to
// the radius the tank has now. A step is at most 4% off, so the scaling never
// shows, and an ease of the camera changes step only a few times.
//
// What it must never do: draw a tank any other way than through
// host.paintTank (the tank design is locked); build a canvas for a look it
// already holds (a hit costs one Map lookup); hold more than its byte budget
// (8 MB, spec 6.13) past the frame that needs it: the looks used least
// recently go first; or take back a canvas it handed out in the frame being
// drawn.
//
// paintTank draws in the main canvas's top-left corner and copies it out, so
// the renderer asks for every sprite it needs before it draws anything of a
// frame (wb-draw.js does), and the frame's first sprite is still to be drawn
// when its last is painted. So the renderer calls frame() once at the start
// of every frame it draws and trim() after its last get(), and a look used in
// the frame being drawn is never evicted: only the looks of earlier frames
// are (on a miss, and at trim()). A sprite get() hands out stays whole until
// the next frame(). A frame whose own looks hold more than the budget (DPR 3
// and a close pinch) holds them while it is drawn, and so does every frame
// that needs the same looks (evicting them at each frame's start would paint
// them again every frame: a canvas built per frame, spec 6.13); the first
// frame that needs fewer trims the cache back to the budget.
//
// r, everywhere here, is drawTank's r (TANK_R x the zoom) in the canvas's
// DEVICE pixels, so a sprite is painted at the resolution it is shown at.

// The scorch drawTank paints darkens the hull for hp under 70, by
// min(0.55, (70 - hp) / 110): hp is stepped down to 5.5 below 70 (an alpha
// step of 0.05), and below 9.5 the darkness no longer changes.
const SCORCH_FROM = 70, SCORCH_STEP = 5.5, SCORCH_MIN = 9.5;
export function scorchKey(hp) {
  const v = Number.isFinite(hp) ? hp : 150;
  if (v >= SCORCH_FROM) return SCORCH_FROM;
  return Math.max(SCORCH_MIN, SCORCH_FROM - SCORCH_STEP * Math.ceil((SCORCH_FROM - v) / SCORCH_STEP));
}

// The radius in 4% steps: step b is drawn at 1.04^b px.
const STEP = 1.04, LN_STEP = Math.log(STEP);
export function radiusBucket(r) {
  return Math.round(Math.log(r) / LN_STEP);
}

// A barrel's 3-degree step.
const AIM_STEP = 3;
const aimOf = (deg) => Math.round((Number.isFinite(deg) ? deg : 45) / AIM_STEP) * AIM_STEP;
const facingOf = (f) => (f === -1 ? -1 : 1);

// The look's name, for people and tests: skin, facing, aim step, scorch step
// and radius step. The cache itself packs the same five into one number
// (packKey below), so a frame builds no string.
export function spriteKey({ skin, facing, aimDeg, hp, r } = {}) {
  return `${String(skin)}|${facingOf(facing)}|${aimOf(aimDeg)}|${scorchKey(hp)}|${radiusBucket(r)}`;
}

// The sprite's canvas around drawTank's reach at radius rb: the barrel's tip
// reaches 3.08 rb above the ground (the mantlet 1.14 rb up, then 1.71 rb of
// tube and brake, half the brake's 0.46 rb width) and 2.41 rb forward of the
// hull's centre; the shadow and the tracks 0.32 rb below. Ground contact is
// at 50% across and 80% down (paintTank's contract), so 3.2 rb above and
// 2.5 rb to each side, plus PAD device px for drawTank's minimum line widths
// (3 and 4 px at any radius) and the antialiasing.
const W_R = 5.0, H_R = 4.0, PAD = 8;
const DEFAULT_BUDGET = 8388608;

export function createSprites(host, budgetBytes = DEFAULT_BUDGET) {
  if (!host || typeof host.paintTank !== 'function') throw new TypeError('wb-sprites createSprites: host is window.WB_HOST, with paintTank');
  const budget = Number.isFinite(budgetBytes) && budgetBytes > 0 ? budgetBytes : DEFAULT_BUDGET;
  // key -> {canvas, ox, oy, rb, bytes, used}; a Map keeps insertion order, so
  // the first entry is always the one used least recently (a hit moves its
  // entry to the end), and the entries used in this frame (used === frame)
  // are always its tail.
  const cache = new Map();
  // skin name -> a small integer for the packed key, given on first sight
  const skins = new Map();
  let hits = 0, misses = 0, bytes = 0, frame = 0;

  // skin, facing, aim, scorch and radius steps in one exact integer (each
  // field has its own range: aim steps of -192..189 degrees, scorch steps
  // 0..11, radius steps -512..511, far wider than any screen needs).
  function packKey(skin, facing, aim, scorch, bucket) {
    let s = skins.get(skin);
    if (s === undefined) { s = skins.size; skins.set(skin, s); }
    const a = Math.max(0, Math.min(127, aim / AIM_STEP + 64));
    const c = Math.round((SCORCH_FROM - scorch) / SCORCH_STEP);
    const b = Math.max(0, Math.min(1023, bucket + 512));
    return (((s * 2 + (facing < 0 ? 1 : 0)) * 128 + a) * 16 + c) * 1024 + b;
  }

  // Down to the budget, oldest first, stopping at the first look used in
  // this frame (all after it are too): that canvas may wait to be drawn.
  function evict() {
    while (bytes > budget && cache.size > 0) {
      const [k, e] = cache.entries().next().value;
      if (e.used === frame) break;
      cache.delete(k);
      bytes -= e.bytes;
      // a canvas of 0 x 0 gives its pixels back at once, before the collector runs
      e.canvas.width = 0; e.canvas.height = 0;
    }
  }

  return {
    // A new frame begins: the sprites handed out before are no longer drawn,
    // so the looks of earlier frames may go from here on.
    frame() { frame++; },
    // The frame has every sprite it draws: the looks it did not use go, least
    // recently used first, until the cache is within its budget.
    trim() { evict(); },
    // The sprite of one tank's look at radius spec.r (device px): {canvas,
    // ox, oy, scale}. Draw the canvas scaled by `scale` with its point (ox,
    // oy), the ground under the hull's centre, on the tank's ground point.
    get(spec) {
      const o = spec || {};
      const r = o.r;
      if (!(Number.isFinite(r) && r > 0)) throw new RangeError(`wb-sprites get: r is drawTank's radius in device px, not ${String(r)}`);
      const skin = typeof o.skin === 'string' ? o.skin : 'olive';
      const facing = facingOf(o.facing), aim = aimOf(o.aimDeg), scorch = scorchKey(o.hp), bucket = radiusBucket(r);
      const key = packKey(skin, facing, aim, scorch, bucket);
      let e = cache.get(key);
      if (e) {
        hits++;
        e.used = frame;
        cache.delete(key); cache.set(key, e);
      } else {
        misses++;
        const rb = Math.pow(STEP, bucket);
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(W_R * rb) + PAD;
        canvas.height = Math.ceil(H_R * rb) + PAD;
        const g = canvas.getContext('2d');
        host.paintTank(g, { r: rb, skin, facing, aimDeg: aim, hp: scorch });
        e = { canvas, ox: canvas.width * 0.5, oy: canvas.height * 0.8, rb, bytes: canvas.width * canvas.height * 4, used: frame };
        cache.set(key, e);
        bytes += e.bytes;
        evict();
      }
      return { canvas: e.canvas, ox: e.ox, oy: e.oy, scale: r / e.rb };
    },
    stats() { return { hits, misses, bytes }; },
    // Every sprite dropped (leaving the fight, a resize to a new resolution).
    clear() {
      for (const e of cache.values()) { e.canvas.width = 0; e.canvas.height = 0; }
      cache.clear();
      bytes = 0;
    },
  };
}
