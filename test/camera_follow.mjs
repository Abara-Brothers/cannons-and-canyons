// The shot-follow camera helper (spec 2.16, 6.6, 6.12; Plan K, task K1; the
// owner's answer 50). Headless: the helper is pure.
//
// public/camera-follow.js decides where the camera looks while a shot flies in
// every mode: it zooms out when a shot leaves the screen, follows it when it
// leaves the zoomed-out view too, holds on the impact and hands the camera
// back. The normal modes' camera and the World Boss fight camera both call it,
// so a mistake here moves the view in every mode at once. It is loaded into an
// EMPTY node:vm context, with no window, document, process or require, so the
// day it leans on a browser or a Node global it throws here instead of on one
// platform only; and the first check proves it put nothing on the global
// object but CameraFollow.
//
// Each check passes or fails as a whole and prints `  ok - <name>` or
// `FAIL <name> <details>`.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('../public/camera-follow.js', import.meta.url), 'utf8'), ctx, { filename: 'camera-follow.js' });
const CF = ctx.CameraFollow;

// S0: an 874 x 402 view zoomed in on a 48,000 x 13,500 world.
const V = { w: 874, h: 402 }, BND = { x0: 0, x1: 48000, y0: 0, y1: 13500, padPx: 0 };
const C0 = { x: 20000, y: 9000, z: 0.08 }, B0 = { x: 24000, y: 6800, z: 0.03 };
const pt = (x, y, vx = 0, vy = 0) => ({ x0: x, y0: y, x1: x, y1: y, vx, vy });
const inp = (o) => ({ shot: 'A', box: null, done: false, end: null, cam: C0, base: B0, view: V, bounds: BND, dt: 0, reduced: false, ...o });

const near = (a, b, eps) => Math.abs(a - b) <= eps;
// Deep equality by value. node:assert's deepStrictEqual compares prototypes,
// and every object the helper builds comes from the vm context's own realm, so
// it would call two identical objects different.
const deq = (a, b) => {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && deq(a[k], b[k]));
};
const js = (o) => JSON.stringify(o);
const nearCam = (t, c, eps) => !!t && near(t.x, c.x, eps) && near(t.y, c.y, eps) && near(t.z, c.z, eps);
const step = (prev, input) => CF.followStep(prev, input);
// Chains followStep calls, feeding each `next` back; returns every result.
const run = (prev, inputs) => {
  const out = [];
  let s = prev;
  for (const i of inputs) { const r = step(s, i); out.push(r); s = r.next; }
  return out;
};
const times = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k]);
  }
  return o;
};

let passed = 0, failed = 0;
function check(name, fn) {
  const bad = [];
  const ok = (cond, label) => { if (!cond) bad.push(label); return !!cond; };
  try { fn(ok); } catch (e) { bad.push(`threw: ${(e && e.stack) || e}`); }
  if (bad.length) {
    failed++;
    const shown = bad.slice(0, 8).join('\n      ');
    console.error(`FAIL ${name} ${shown}${bad.length > 8 ? `\n      ... and ${bad.length - 8} more` : ''}`);
  } else {
    passed++;
    console.log(`  ok - ${name}`);
  }
}

// The states later checks start from, built once in the order the brief gives.
const T = {};
const build = () => {
  T.trigger = step(null, inp({ box: pt(24000, 6000), dt: 0.05 }));
  const ease = run(T.trigger.next, [inp({ box: pt(24000, 6000), dt: 0.075 }), inp({ box: pt(24000, 6000), dt: 0.075 })]);
  T.ease = ease[1];
  T.outDone = step(T.ease.next, inp({ box: pt(24000, 6000), dt: 0.3 }));
  T.follow = run(T.outDone.next, times(60, () => inp({ box: pt(24000, -20000), dt: 1 / 60 })));
  T.fol = T.follow[T.follow.length - 1];
};
try { build(); } catch (e) { console.error(`FAIL setup threw: ${(e && e.stack) || e}`); process.exit(1); }

check('loads alone', (ok) => {
  ok(deq(Object.keys(ctx), ['CameraFollow']), `global keys ${js(Object.keys(ctx))}`);
  ok(deq(Object.keys(CF).sort(), ['FOLLOW', 'boxOutside', 'followCancel', 'followStep', 'smoothDamp']), `exports ${js(Object.keys(CF).sort())}`);
  ok(deq(CF.FOLLOW, { MARGIN: 0.06, OUT_S: 0.45, TRACK_S: 0.25, LEAD_S: 0.25, EDGE: 0.1, HOLD_S: 0.5, BACK_S: 0.9 }), `FOLLOW ${js(CF.FOLLOW)}`);
  ok(Object.isFrozen(CF.FOLLOW), 'FOLLOW is not frozen');
});

check('6% margin', (ok) => {
  // The inset edges are y 6789 and x 24807.
  ok(CF.boxOutside(pt(20000, 6790), C0, V, 0.06) === false, 'y 6790 counted outside');
  ok(CF.boxOutside(pt(20000, 6788), C0, V, 0.06) === true, 'y 6788 counted inside');
  ok(CF.boxOutside(pt(24807, 9000), C0, V, 0.06) === false, 'x 24807 counted outside');
  ok(CF.boxOutside(pt(24808, 9000), C0, V, 0.06) === true, 'x 24808 counted inside');
});

check('idle inside', (ok) => {
  const r = step(null, inp({ box: pt(20000, 6790) }));
  ok(deq(r, { next: null, target: null }), `got ${js(r)}`);
});

check('trigger', (ok) => {
  const r = T.trigger;
  ok(r.next && r.next.phase === 'out', `phase ${r.next && r.next.phase}`);
  ok(r.next && nearCam(r.next.view, { x: 24000, y: 6800, z: 0.03 }, 1e-6), `view ${js(r.next && r.next.view)}`);
  ok(deq(r.target, { x: 20000, y: 9000, z: 0.08, mix: 1, cut: false }), `target ${js(r.target)} (the trigger frame must not move the camera)`);
});

check('out ease', (ok) => {
  const t = T.ease.target;
  const e = 19 / 27;
  ok(near(t.z, 0.08 - 0.05 * e, 1e-12), `z ${t.z}`);
  ok(near(t.x, 20000 + 4000 * e, 1e-6), `x ${t.x}`);
  ok(near(t.y, 9000 - 2200 * e, 1e-6), `y ${t.y}`);
  ok(nearCam(T.outDone.target, { x: 24000, y: 6800, z: 0.03 }, 1e-6), `after 0.45 s ${js(T.outDone.target)}`);
  ok(T.outDone.next && T.outDone.next.phase === 'out', `phase after 0.45 s ${T.outDone.next && T.outDone.next.phase}`);
});

check('never zooms in', (ok) => {
  const r = step(null, inp({ cam: { x: 20000, y: 9000, z: 0.02 }, box: pt(24000, -1000) }));
  ok(r.next && r.next.view.z === 0.02, `view ${js(r.next && r.next.view)}`);
});

check('zoomed-out view clamped', (ok) => {
  const r = step(null, inp({ base: { x: 1000, y: 100, z: 0.03 }, box: pt(24000, 6000) }));
  ok(r.next && near(r.next.view.x, 874 / 0.06, 1e-6), `view.x ${r.next && r.next.view.x}`);
  ok(r.next && near(r.next.view.y, 6700, 1e-6), `view.y ${r.next && r.next.view.y}`);
});

check('follow, no ceiling', (ok) => {
  const notFollow = T.follow.findIndex((r) => !r.next || r.next.phase !== 'follow');
  ok(notFollow === -1, `call ${notFollow} is in ${T.follow[notFollow] && T.follow[notFollow].next && T.follow[notFollow].next.phase}`);
  const t = T.fol.target;
  ok(near(t.z, 0.03, 1e-12), `z ${t.z}`);
  ok(near(t.y, -20000, 100), `y ${t.y}`);
  ok(near(t.x, 24000, 100), `x ${t.x}`);
});

check('lead', (ok) => {
  let y = -20000, s = T.fol.next, r = null;
  for (let k = 0; k < 90; k++) {
    y += -8000 / 60;
    r = step(s, inp({ box: pt(24000, y, 0, -8000), dt: 1 / 60 }));
    s = r.next;
  }
  // One frame of travel is 133; without the lead the camera trails by about 2,000.
  ok(r.next && r.next.phase === 'follow', `phase ${r.next && r.next.phase}`);
  ok(near(r.target.y, y, 150), `camera y ${r.target.y} vs box y ${y}`);
});

check('guard', (ok) => {
  const bx = T.fol.target.x + 0.6 * 874 / 0.03;
  const r = step(T.fol.next, inp({ box: pt(bx, -20000), dt: 1 / 60 }));
  ok(Math.abs(bx - r.target.x) <= 0.4 * 874 / 0.03 + 1e-6, `box x ${bx}, camera x ${r.target.x}`);
});

check('horizontal clamp', (ok) => {
  const r = step(T.fol.next, inp({ box: pt(60000, 6800), dt: 1 / 60 }));
  ok(near(r.target.x, 48000 - 874 / 0.06, 1e-6), `x ${r.target.x}`);
  ok(r.next.v.x === 0, `v.x ${r.next.v.x}`);
  const p = step(T.fol.next, inp({ box: pt(60000, 6800), dt: 1 / 60, bounds: { ...BND, padPx: 40 } }));
  ok(near(p.target.x, 48000 + 40 / 0.03 - 874 / 0.06, 1e-6), `x with padPx 40 ${p.target.x}`);
  const wide = { x: 24000, y: 6000, z: 0.01 };
  const w = run(null, times(2, () => inp({ cam: wide, base: wide, box: pt(24000, -30000), dt: 1 / 60 })));
  ok(w[1].next && w[1].next.phase === 'follow', `wide view, second call in ${w[1].next && w[1].next.phase}`);
  ok(w[1].target && w[1].target.x === 24000, `wide view x ${w[1].target && w[1].target.x}`);
});

check('bottom clamp only', (ok) => {
  const r = step(T.fol.next, inp({ box: pt(24000, 20000), dt: 1 / 60 }));
  ok(near(r.target.y, 6800, 1e-6), `below the ground: y ${r.target.y}`);
  const up = run(T.fol.next, times(60, () => inp({ box: pt(24000, -50000), dt: 1 / 60 })));
  const t = up[up.length - 1].target;
  ok(t.y < -40000, `far above the world: y ${t.y}`);
});

const END = { x: 30000, y: 9500 };
const doneIn = (o) => inp({ done: true, end: END, box: null, ...o });
check('hold then back', (ok) => {
  const h0 = step(T.fol.next, doneIn({ dt: 0 }));
  ok(h0.next && h0.next.phase === 'hold', `done gives ${h0.next && h0.next.phase}`);
  const h1 = step(h0.next, doneIn({ dt: 0.25 }));
  ok(h1.next && h1.next.phase === 'hold', `0.25 s gives ${h1.next && h1.next.phase}`);
  ok(h1.target.x > h0.target.x && h1.target.x <= 30000, `hold x ${h0.target.x} then ${h1.target.x}`);
  const b0 = step(h1.next, doneIn({ dt: 0.25 }));
  ok(b0.next && b0.next.phase === 'back' && b0.target.mix === 1, `0.5 s gives ${b0.next && b0.next.phase}, mix ${b0.target && b0.target.mix}`);
  const b1 = step(b0.next, doneIn({ dt: 0.45 }));
  ok(b1.target && b1.target.mix === 0.5, `mix ${b1.target && b1.target.mix}`);
  ok(b1.target && b1.target.x === b0.target.x && b1.target.y === b0.target.y && b1.target.z === b0.target.z,
    `back moved ${js(b0.target)} to ${js(b1.target)}`);
  const b2 = step(b1.next, doneIn({ dt: 0.45 }));
  ok(deq(b2, { next: null, target: null }), `after 0.9 s ${js(b2)}`);
});

check('hold after zoom-out only', (ok) => {
  const r = step(T.trigger.next, doneIn({ dt: 0.6 }));
  ok(r.next && r.next.phase === 'hold', `phase ${r.next && r.next.phase}`);
  ok(r.target && r.target.x === 24000 && r.target.y === 6800 && r.target.z === 0.03, `target ${js(r.target)}`);
});

check('pending waits', (ok) => {
  const r = step(T.fol.next, inp({ box: null, done: false, dt: 0.1 }));
  ok(r.next && r.next.phase === 'follow', `phase ${r.next && r.next.phase}`);
  ok(deq(r.target, T.fol.target), `target ${js(r.target)} vs ${js(T.fol.target)}`);
  ok(deq(r.next.v, { x: 0, y: 0 }), `v ${js(r.next.v)}`);
});

check('new shot', (ok) => {
  const hold = step(T.fol.next, doneIn({ dt: 0 })).next;
  ok(hold.phase === 'hold' && hold.shot === 'A', `start state ${js(hold)}`);
  const quiet = step(hold, inp({ shot: 'B', box: pt(20000, 6790), dt: 1 / 60 }));
  ok(deq(quiet, { next: null, target: null }), `inside: ${js(quiet)}`);
  const loud = step(hold, inp({ shot: 'B', box: pt(24000, 6000), dt: 1 / 60 }));
  ok(loud.next && loud.next.phase === 'out', `outside: phase ${loud.next && loud.next.phase}`);
  ok(loud.next && loud.next.shot === 'B', `outside: shot ${loud.next && loud.next.shot}`);
  ok(loud.next && deq(loud.next.from, C0), `outside: from ${js(loud.next && loud.next.from)}`);
});

check('shot gone', (ok) => {
  const f = step(T.fol.next, inp({ shot: null, box: pt(24000, -20000), dt: 1 / 60 }));
  ok(f.next && f.next.phase === 'back', `follow: phase ${f.next && f.next.phase}`);
  ok(f.next && f.next.t === 0, `follow: t ${f.next && f.next.t}`);
  ok(f.target && f.target.mix === 1, `follow: mix ${f.target && f.target.mix}`);
  // The page clears S.anim 0.6 s after the impact: in hold or back a missing
  // shot changes nothing but the clock.
  const hold = step(T.fol.next, doneIn({ dt: 0 })).next;
  const back = step(step(hold, doneIn({ dt: 0.5 })).next, doneIn({ dt: 0.1 })).next;
  ok(back.phase === 'back', `back state is ${back.phase}`);
  for (const [label, s] of [['hold', hold], ['back', back]]) {
    const gone = step(s, doneIn({ shot: null, dt: 0.1 }));
    const same = step(s, doneIn({ dt: 0.1 }));
    ok(gone.next && gone.next.phase === s.phase && near(gone.next.t, s.t + 0.1, 1e-12), `${label}: ${js(gone.next)}`);
    ok(deq(gone, same), `${label}: without the shot ${js(gone)}, with it ${js(same)}`);
  }
});

check('cancel', (ok) => {
  ok(deq(CF.followCancel('A'), { phase: 'off', shot: 'A' }), `followCancel('A') ${js(CF.followCancel('A'))}`);
  ok(CF.followCancel(null) === null, `followCancel(null) ${js(CF.followCancel(null))}`);
  const off = { phase: 'off', shot: 'A' };
  const r = step(off, inp({ box: pt(24000, 500), dt: 1 / 60 }));
  ok(r.target === null, `target ${js(r.target)}`);
  ok(deq(r.next, off), `next ${js(r.next)}`);
  const b = step(off, inp({ shot: 'B', box: pt(24000, 500), dt: 1 / 60 }));
  ok(b.next && b.next.phase === 'out', `another shot: ${js(b.next)}`);
});

const R = (o) => inp({ reduced: true, dt: 1 / 60, ...o });
check('reduced motion cuts', (ok) => {
  const q1 = step(null, R({ box: pt(24000, 6000) }));
  ok(nearCam(q1.target, { x: 24000, y: 6800, z: 0.03 }, 1e-6) && q1.target.mix === 1 && q1.target.cut === true, `trigger ${js(q1.target)}`);
  const q2 = step(q1.next, R({ box: pt(24000, 500) }));
  ok(q2.next && q2.next.phase === 'follow' && q2.target.y === 500 && q2.target.cut === true, `cut to the shell ${js(q2.next && q2.next.phase)} ${js(q2.target)}`);
  const q3 = step(q2.next, R({ box: pt(24000, 600) }));
  ok(q3.target.x === q2.target.x && q3.target.y === q2.target.y && q3.target.z === q2.target.z && q3.target.cut === false, `still ${js(q3.target)}`);
  let r = step(q3.next, R({ done: true, end: { x: 24000, y: 600 }, box: null }));
  const holds = [r];
  for (let k = 0; k < 3; k++) { r = step(r.next, R({ done: true, end: { x: 24000, y: 600 }, box: null, dt: 0.125 })); holds.push(r); }
  holds.forEach((h, k) => {
    ok(h.next && h.next.phase === 'hold', `hold call ${k}: ${h.next && h.next.phase}`);
    ok(h.target.x === q3.target.x && h.target.y === q3.target.y && h.target.z === q3.target.z && h.target.cut === false && h.target.mix === 1,
      `hold call ${k}: ${js(h.target)}`);
  });
  const back = step(r.next, R({ done: true, end: { x: 24000, y: 600 }, box: null, dt: 0.125 }));
  ok(back.next && back.next.phase === 'back' && back.target.mix === 0 && back.target.cut === true, `at 0.5 s ${js(back.next && back.next.phase)} ${js(back.target)}`);
  const gone = step(back.next, R({ done: true, end: { x: 24000, y: 600 }, box: null }));
  ok(deq(gone, { next: null, target: null }), `after the cut back ${js(gone)}`);
});

check('reduced hold re-centres once', (ok) => {
  const q1 = step(null, R({ box: pt(24000, 6000) }));
  const q2 = step(q1.next, R({ box: pt(24000, 500) }));
  ok(nearCam(q2.next.cam, { x: 24000, y: 500, z: 0.03 }, 0), `start ${js(q2.next.cam)}`);
  const h = step(q2.next, R({ done: true, end: { x: 24000, y: 6530 }, box: null }));
  ok(h.next && h.next.phase === 'hold', `phase ${h.next && h.next.phase}`);
  ok(h.target.x === 24000 && h.target.y === 6530 && h.target.cut === true, `re-centre ${js(h.target)}`);
  const h2 = step(h.next, R({ done: true, end: { x: 24000, y: 6530 }, box: null }));
  ok(h2.target.x === 24000 && h2.target.y === 6530 && h2.target.z === h.target.z && h2.target.cut === false, `then ${js(h2.target)}`);
});

check('World Boss width', (ok) => {
  const wb = { x: 24900, y: 2760, z: 0.0434 }, wv = { w: 750, h: 238 };
  const wbnd = { x0: 0, x1: 49800, y0: 0, y1: 6900, padPx: 0 };
  const hw = 750 / 0.0868;
  let s = null, x = 600, follows = 0;
  for (let k = 0; k < 72; k++) {
    const box = pt(x, 4370, 20000, 0);
    const r = step(s, inp({ cam: wb, base: wb, view: wv, bounds: wbnd, box, dt: 1 / 60 }));
    ok(r.target !== null, `call ${k}: no target`);
    if (r.target) {
      ok(r.target.x - hw >= -1e-6 && r.target.x + hw <= 49800 + 1e-6, `call ${k}: camera x ${r.target.x} shows past the world`);
      if (r.next.phase === 'follow') {
        follows++;
        ok(Math.abs(x - r.target.x) <= 750 / (2 * r.target.z) && Math.abs(4370 - r.target.y) <= 238 / (2 * r.target.z),
          `call ${k}: box (${x}, 4370) outside the view at ${js(r.target)}`);
      }
    }
    s = r.next;
    x += 20000 / 60;
  }
  ok(follows > 60, `only ${follows} calls in follow`);
});

check('pure', (ok) => {
  const cases = [
    [T.trigger.next, inp({ box: pt(24000, 6000), dt: 0.075 })],
    [T.fol.next, inp({ box: pt(30000, -21000, 500, -900), dt: 1 / 60 })],
    [T.fol.next, doneIn({ dt: 0.1 })],
    [step(T.fol.next, doneIn({ dt: 0 })).next, doneIn({ dt: 0.1 })],
    [step(step(T.fol.next, doneIn({ dt: 0 })).next, doneIn({ dt: 0.5 })).next, doneIn({ dt: 0.1 })],
    [T.fol.next, inp({ box: pt(24000, -20000), dt: 1 / 60, reduced: true })],
  ];
  cases.forEach(([prev, input], k) => {
    const before = js(prev), inBefore = js(input);
    deepFreeze(prev);
    deepFreeze(input);
    let r = null;
    try { r = step(prev, input); } catch (e) { ok(false, `case ${k} threw ${e && e.message}`); return; }
    ok(js(prev) === before, `case ${k}: prev changed`);
    ok(js(input) === inBefore, `case ${k}: input changed`);
    ok(r && r.next !== prev, `case ${k}: next is prev itself`);
  });
});

check('non-finite input', (ok) => {
  const box = pt(24000, 6000);
  for (const prev of [null, T.fol.next]) {
    const label = prev ? 'following' : 'idle';
    ok(deq(step(prev, inp({ box, cam: { ...C0, z: NaN } })), { next: null, target: null }), `${label}: cam.z NaN`);
    ok(deq(step(prev, inp({ box, base: { ...B0, x: Infinity } })), { next: null, target: null }), `${label}: base.x Infinity`);
    ok(deq(step(prev, inp({ box, view: { w: 0, h: 402 } })), { next: null, target: null }), `${label}: view.w 0`);
  }
});

check('smoothDamp', (ok) => {
  let x = 0, v = 0, prevX = 0;
  for (let k = 1; k <= 30; k++) {
    const r = CF.smoothDamp(x, 1000, v, 0.25, 1 / 60);
    x = r.x; v = r.v;
    ok(x >= prevX, `step ${k}: x fell from ${prevX} to ${x}`);
    ok(x <= 1000, `step ${k}: x ${x} passed the target`);
    prevX = x;
    if (k === 15) ok(1000 - x >= 360 && 1000 - x <= 450, `after 0.25 s 1000 - x = ${1000 - x}`);
    if (k === 30) ok(1000 - x >= 60 && 1000 - x <= 120, `after 0.5 s 1000 - x = ${1000 - x}`);
  }
});

if (failed) {
  console.error(`${failed} FAILED`);
  process.exit(1);
}
console.log('all camera_follow checks passed');
