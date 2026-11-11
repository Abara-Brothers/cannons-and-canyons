// World Boss Arena detail: the measuring and the levels (spec 6.10, answer
// 53; Plan C, task C7).
//
// Why it exists: a fight draws a widened arena, a boss, up to fifty tanks and
// their shells, and a phone that cannot keep up must draw less rather than
// stutter. Arena detail is Auto by default (High, Medium or Low picked for
// this phone and stepped down on a low frame rate) or a manual level the
// player sets in Bay controls, which nothing here ever changes.
//
// The signal is the frame interval, not script draw time: on iPhone the
// canvas is painted by WebKit's GPU process after the script has recorded
// it, so a phone held back by fill rate shows a short draw and long gaps
// between frames (spec 6.10, R1-5). The meter therefore judges the gaps
// between requestAnimationFrame callbacks against the display's own refresh
// interval R, measured at home (refreshFrom), and keeps draw time only as a
// second signal. A phone in Low Power Mode or under a thermal cap shows
// steady 33.3 ms gaps with a light draw; that is "capped", not slow, and
// Auto never steps down for it.
//
// It is pure: no DOM, no clock, no storage, no random number, no global. The
// caller (task C22, in the fight) reads the time, stores the choice and the
// Auto history (cc_wb_detail, cc_wb_detail_auto) and applies a level; this
// file only measures and decides. The caller resets the meter after every
// level change and after a return from the background, because the samples
// before either belong to a different level, or are a pause and not a frame
// rate. app.js holds a five-line twin of refreshFrom (task C11), because a
// classic script cannot import this module; wb_detail_unit pins this copy
// and c11 pins that one to the same answers, so change both together.

// What each level changes (the spec 6.10 table): the arena's o.quality is the
// level number itself; dprCap caps the canvas resolution; particles caps the
// explosion and debris particles; shells is how others' shells are drawn
// (full trails, short trails, plain arcs with no trail); smoke scales the
// boss's smoke and small fires; cine scales the finale and fusion particles.
// Frozen, because every screen of the fight and Bay controls reads the same
// table and none of them may change it for the others.
export const LEVELS = Object.freeze({
  2: Object.freeze({ name: 'High', dprCap: 3, particles: 400, shells: 'full', smoke: 1, cine: 1 }),
  1: Object.freeze({ name: 'Medium', dprCap: 2, particles: 220, shells: 'short', smoke: 0.6, cine: 0.6 }),
  0: Object.freeze({ name: 'Low', dprCap: 1.5, particles: 120, shells: 'arcs', smoke: 0.3, cine: 0.35 }),
});

const HIGH = 2;
// R before (or without) a measurement: a 60 Hz display.
const DEFAULT_R = 16.7;
// An interval over 50 ms at home is a hitch (a screen opening, a layout), not
// the display's refresh, so refreshFrom ignores it.
const REFRESH_MAX_MS = 50;
// Every verdict looks back over the last 3 s of frames, and none is given
// until 3 s of frames have been seen since the last reset.
const WINDOW_MS = 3000;
// Capped: the middle half of the intervals within 3 ms of each other, their
// median within 1.5 ms of 33.3 ms and the median draw under 13.3 ms (40% of
// 33.3).
const CAP_MS = 33.3;
const CAP_NEAR_MS = 1.5;
const CAP_SPREAD_MS = 3;
const CAP_DRAW_MS = 13.3;
// Slow: the median interval above 1.25 R and the 90th percentile above
// 1.5 R, or the median draw above 14 ms.
const SLOW_MEDIAN = 1.25;
const SLOW_P90 = 1.5;
const SLOW_DRAW_MS = 14;
// The next fight tries one level up when the last one's 90th percentile
// interval was within 1.1 R.
const TRY_UP = 1.1;

// The q-th quantile (0 to 1) of an ascending array, interpolated between the
// two nearest ranks, so q 0.5 is the usual median (the mean of the middle two
// of an even count). NaN for an empty array.
function quantile(sorted, q) {
  const n = sorted.length;
  if (!n) return NaN;
  const h = (n - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, n - 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

const ascending = (a) => a.slice().sort((x, y) => x - y);

// The display's refresh interval R from 2 s of requestAnimationFrame
// intervals measured at home: their median, ignoring any over 50 ms (and any
// that is not a positive number); 16.7 with none left.
export function refreshFrom(intervalsMs) {
  const steady = (Array.isArray(intervalsMs) ? intervalsMs : [])
    .filter((v) => Number.isFinite(v) && v > 0 && v <= REFRESH_MAX_MS);
  return steady.length ? quantile(ascending(steady), 0.5) : DEFAULT_R;
}

// A frame-rate meter for one fight at one level. push() takes each frame's
// interval since the last one, its draw time and its requestAnimationFrame
// time (which never goes back); verdict(atMs) judges the frames of the 3 s
// up to atMs: 'filling' before 3 s of frames since the last reset, then
// 'capped', 'slow' or 'ok' by the rules above, capped checked first so a
// steady 30 fps never reads as slow. p90() is the 90th percentile interval
// of every frame since the last reset (the fight at its current level, what
// the next fight's try-up asks about), not only the last 3 s, so a heavy
// finale alone does not hold the next fight down; it sorts every one of
// those frames, so it is read once, when the fight's history is stored, and
// never every frame. A frame with no usable interval or time is ignored; a
// missing draw time counts as 0.
export function createMeter(R) {
  const r = Number.isFinite(R) && R > 0 ? R : DEFAULT_R;
  let recent = [];   // {iv, draw, at} of the last 3 s, oldest first
  let all = [];      // every interval since the last reset
  let startAt = NaN; // when the first frame since the last reset began
  let lastAt = NaN;  // when the latest frame ended
  return {
    push(intervalMs, drawMs, atMs) {
      if (!(Number.isFinite(intervalMs) && intervalMs > 0 && Number.isFinite(atMs))) return;
      const draw = Number.isFinite(drawMs) && drawMs > 0 ? drawMs : 0;
      // A frame's samples cover the time from when it began, its interval
      // before its time, so 180 frames of 16.7 ms are 3,006 ms of frames.
      if (!all.length) startAt = atMs - intervalMs;
      lastAt = atMs;
      recent.push({ iv: intervalMs, draw, at: atMs });
      all.push(intervalMs);
      while (recent.length && recent[0].at <= atMs - WINDOW_MS) recent.shift();
    },
    verdict(atMs) {
      if (!all.length || lastAt - startAt < WINDOW_MS) return 'filling';
      const now = Number.isFinite(atMs) ? atMs : lastAt;
      const win = recent.filter((s) => s.at > now - WINDOW_MS && s.at <= now);
      if (!win.length) return 'filling';
      const iv = ascending(win.map((s) => s.iv));
      const median = quantile(iv, 0.5);
      const draw = quantile(ascending(win.map((s) => s.draw)), 0.5);
      if (quantile(iv, 0.75) - quantile(iv, 0.25) <= CAP_SPREAD_MS
        && Math.abs(median - CAP_MS) <= CAP_NEAR_MS
        && draw < CAP_DRAW_MS) return 'capped';
      if ((median > SLOW_MEDIAN * r && quantile(iv, 0.9) > SLOW_P90 * r) || draw > SLOW_DRAW_MS) return 'slow';
      return 'ok';
    },
    p90() {
      return quantile(ascending(all), 0.9);
    },
    reset() {
      recent = [];
      all = [];
      startAt = NaN;
      lastAt = NaN;
    },
  };
}

// The level a fight starts at. choice is cc_wb_detail ('auto', 'high',
// 'medium' or 'low'; anything else, or nothing stored, is Auto, the
// default); auto is the stored Auto history {level, p90, R} of the last
// fight. A manual level is fixed and never probes. Auto always probes (the
// caller steps it down on 'slow'): from High with no history (or one that
// does not read as one), else from the last fight's level, one level up
// (never above High) when that fight's 90th percentile interval was within
// 1.1 of its R. A p90 that is not a number (a fight with no frames stores
// NaN, which JSON writes as null, and null compares as 0) never tries up.
export function startLevel({ choice, auto } = {}) {
  const manual = choice === 'high' ? 2 : choice === 'medium' ? 1 : choice === 'low' ? 0 : -1;
  if (manual >= 0) return { level: manual, probing: false };
  const h = auto && typeof auto === 'object' ? auto : null;
  if (!h || !Number.isInteger(h.level) || h.level < 0 || h.level > HIGH) return { level: HIGH, probing: true };
  const smooth = Number.isFinite(h.p90) && Number.isFinite(h.R) && h.R > 0 && h.p90 <= TRY_UP * h.R;
  return { level: Math.min(HIGH, h.level + (smooth ? 1 : 0)), probing: true };
}

// The level after a verdict: 'slow' steps down one, never below Low; every
// other verdict ('ok', 'capped', 'filling') keeps it.
export function afterVerdict(level, verdict) {
  return verdict === 'slow' ? Math.max(0, level - 1) : level;
}
