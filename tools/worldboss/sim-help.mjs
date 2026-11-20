#!/usr/bin/env node
// tools/worldboss/sim-run.sh's helper (Plan C task C24; spec 12.5).
//
// WHY THIS FILE EXISTS. sim-run.sh is bash, and the parts of the simulator
// run that are not commands to simctl or xcodebuild are here: reading
// simctl's JSON, waiting on the stand's log, playing the same fight in
// headless Chrome, reading and writing PNGs, the frame plan, the comparison
// of each Safari frame with Chrome's, the facts that the score card lies
// inside the page Safari shows, the app's own reports, and the native copy
// of config.js. It was a heredoc that each run wrote out; as a tracked file
// the house rules scan it like every other tool (rule 25's resolver flag on
// every Chrome it launches, rule 27's ids).
//
// What it must never do: launch a Chrome of its own (it uses
// test/fixtures/wb-page.mjs openChrome, which passes house rule 25's
// resolver flag; the flag is not spelled out here, because rule 25 counts
// the flag's text against a file's launches, and a copy in a comment would
// let an unflagged launch added to this file pass), reach a host
// other than the stand on 127.0.0.1, or write anywhere but the paths
// sim-run.sh gives it (all in its OUT_DIR, outside the repo) and the ignored
// ios/App/App/public/config.js that patch-config is pointed at.
//
// Usage: node tools/worldboss/sim-help.mjs <command> [args]; the commands
// are the keys of C below, each with its arguments in its comment.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd, ...a] = process.argv.slice(2);
const stand = () => import(new URL('./stand.mjs', import.meta.url).href);
const get = async (base, p) => (await fetch(base + p, { cache: 'no-store' })).json();
const log = (base) => get(base, '/__stand/log');
async function waitFor(fn, ms, step = 250) {
  const t0 = Date.now();
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(step); }
}
const markOf = (L, who, k, after) => L.marks.find((m) => m.who === who && m.k === k && m.got > after) || null;
const joinOf = (L, who, after) => L.joins.find((j) => j.who === who && j.at > after) || null;
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// What a page must show at a mark of each kind (stand.mjs MARKS).
function shows(m, kind) {
  if (!m) return 'no report from the page';
  if (m.err) return 'the page could not read the fight: ' + m.err;
  const inView = m.boss && m.boss.inView;
  if (kind === 'fight' || kind === 'merge') {
    if (!m.hud) return 'no HUD';
    if (!inView) return 'the boss is outside the view';
    if (kind === 'merge' && m.cine !== 'merge') return `the cinema is ${m.cine}, not the merge`;
    if (kind === 'fight' && m.cine) return `the cinema is ${m.cine} in the fight`;
  }
  if (kind === 'finale') { if (m.cine !== 'finale') return `the cinema is ${m.cine}, not the finale`; if (!inView) return 'the boss is outside the view'; }
  if (kind === 'card' && !m.card) return 'no score card';
  return '';
}

// A box the driver reported ([left, top, right, bottom], CSS px in the
// page's own frame) as whole pixels of a page w x h: the pixels wholly inside
// it. A missing, malformed, empty or off-page box is refused with the
// reason, never turned into a region that passes.
function regionOf(b, w, h) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return { why: 'no card box was reported' };
  const R = { x0: Math.ceil(b[0]), y0: Math.ceil(b[1]), x1: Math.floor(b[2]), y1: Math.floor(b[3]) };
  if (R.x1 <= R.x0 || R.y1 <= R.y0) return { why: `the card box ${JSON.stringify(b)} is empty` };
  if (R.x0 < 0 || R.y0 < 0 || R.x1 > w || R.y1 > h) return { why: `the card box ${JSON.stringify(b)} is off the ${w}x${h} page` };
  return R;
}

// PNG: 8-bit RGB or RGBA, not interlaced (simctl, AVFoundation and Chrome all write that).
function readPng(file) {
  const b = readFileSync(file);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error(file + ': not a PNG');
  let o = 8, w = 0, h = 0, depth = 0, type = 0, inter = 0;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o), kind = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + len);
    if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; inter = d[12]; }
    else if (kind === 'IDAT') idat.push(d);
    else if (kind === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || inter) throw new Error(`${file}: PNG depth ${depth} type ${type} interlace ${inter} is not read here`);
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const l = i >= bpp ? cur[i - bpp] : 0, up = prev[i], ul = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += l; else if (f === 2) v += up; else if (f === 3) v += (l + up) >> 1;
      else if (f === 4) { const p = l + up - ul, pa = Math.abs(p - l), pb = Math.abs(p - up), pc = Math.abs(p - ul); v += pa <= pb && pa <= pc ? l : pb <= pc ? up : ul; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) { const s = x * bpp, d = (y * w + x) * 4; px[d] = cur[s]; px[d + 1] = cur[s + 1]; px[d + 2] = cur[s + 2]; px[d + 3] = bpp === 4 ? cur[s + 3] : 255; }
    [prev, cur] = [cur, prev];
  }
  return { w, h, px };
}
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function writePng(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(rgb[y * w * 3 + x])));
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
// Box average down by an integer factor: device pixels to CSS pixels (k = dpr), or coarser.
function box(img, k) {
  const w = Math.floor(img.w / k), h = Math.floor(img.h / k), px = new Float32Array(w * h * 3), n = k * k;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) { let s = ((y * k + j) * img.w + x * k) * 4; for (let i = 0; i < k; i++, s += 4) { r += img.px[s]; g += img.px[s + 1]; b += img.px[s + 2]; } }
    const d = (y * w + x) * 3; px[d] = r / n; px[d + 1] = g / n; px[d + 2] = b / n;
  }
  return { w, h, px };
}
// Mean absolute difference of each channel, B laid on A dy rows down: over
// the whole of B, or over the region R of B ({x0, y0, x1, y1}, x1 and y1
// exclusive) when one is given.
function mad(A, B, dy, R = null) {
  const s = [0, 0, 0], x0 = R ? R.x0 : 0, x1 = R ? R.x1 : Math.min(A.w, B.w), y0 = R ? R.y0 : 0, y1 = R ? R.y1 : B.h;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    const ay = y + dy; if (ay < 0 || ay >= A.h) continue;
    for (let x = x0; x < x1; x++) { const p = (ay * A.w + x) * 3, q = (y * B.w + x) * 3; s[0] += Math.abs(A.px[p] - B.px[q]); s[1] += Math.abs(A.px[p + 1] - B.px[q + 1]); s[2] += Math.abs(A.px[p + 2] - B.px[q + 2]); n++; }
  }
  return n ? s.map((v) => v / n) : [Infinity, Infinity, Infinity];
}
const sum3 = (m) => m[0] + m[1] + m[2];

const C = {
  // simctl list devices available -j on stdin: the newest iPhone 17 and WB SE.
  'pick-devices'() {
    const j = JSON.parse(readFileSync(0, 'utf8'));
    const ver = (rt) => { const m = /SimRuntime\.iOS-(\d+)-(\d+)(?:-(\d+))?$/.exec(rt); return m ? [+m[1], +m[2], +(m[3] || 0)] : null; };
    const newer = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    const out = {};
    for (const [rt, devs] of Object.entries(j.devices)) {
      const v = ver(rt); if (!v) continue;
      for (const d of devs) for (const [key, name] of [['IP17', 'iPhone 17'], ['SE', 'WB SE']])
        if (d.isAvailable && d.name === name && (!out[key] || newer(v, out[key].v) > 0)) out[key] = { v, udid: d.udid, rt, state: d.state };
    }
    for (const [k, d] of Object.entries(out)) console.log(`${k} ${d.udid} ${d.rt} ${d.state}`);
  },
  // simctl list runtimes available -j on stdin, the SE's device type as the
  // argument: the iOS runtimes that list it, newest first.
  'se-runtimes'() {
    const j = JSON.parse(readFileSync(0, 'utf8'));
    const r = j.runtimes.filter((x) => x.isAvailable && /SimRuntime\.iOS-/.test(x.identifier) && (x.supportedDeviceTypes || []).some((t) => t.identifier === a[0]));
    r.sort((x, y) => y.version.localeCompare(x.version, undefined, { numeric: true }));
    for (const x of r) console.log(x.identifier);
  },
  field() { const [file, key] = a; const line = readFileSync(file, 'utf8').split('\n').find((l) => l.trim().startsWith('{')); const v = line ? JSON.parse(line)[key] : null; console.log(v == null ? '' : v); },
  async const() { const m = await stand(); console.log(m[a[0]]); },
  async 'wait-mark'() { const [base, who, k, after, ms] = a; const m = await waitFor(async () => markOf(await log(base), who, k, +after), +ms); if (!m) process.exit(1); console.log(JSON.stringify(m)); },
  async 'wait-join'() { const [base, who, after, ms] = a; const j = await waitFor(async () => joinOf(await log(base), who, +after), +ms, 100); if (!j) process.exit(1); console.log(j.at); },
  async cue() { const [base, cue, who] = a; console.log(JSON.stringify(await get(base, `/__stand/go?cue=${encodeURIComponent(cue)}&who=${encodeURIComponent(who)}`))); },
  async 'save-log'() { const [base, file] = a; writeFileSync(file, JSON.stringify(await log(base), null, 1)); },
  // Which recording frame shows each mark by the recording's own clock (n),
  // and its neighbours within the spread: dir J R0 fps spread. Writes
  // plan.json; prints every frame number to keep.
  async plan() {
    const [dir, J, R0, fps, spread] = a.map((x, i) => (i ? +x : x));
    const { MARKS } = await stand();
    const marks = MARKS.map((m) => {
      const n = Math.max(1 + spread, Math.round(((J + m.at - R0) / 1000) * fps) + 1);
      return { k: m.k, kind: m.kind, at: m.at, n, off: Math.round(R0 + ((n - 1) / fps) * 1000 - J) };
    });
    writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ J, R0, fps, spread, marks }, null, 1));
    console.log([...new Set(marks.flatMap((m) => Array.from({ length: 2 * spread + 1 }, (_, i) => m.n - spread + i)))].join(' '));
  },
  // The plan's own frame for each mark as <prefix>-<mark>.png: dir prefix.
  'name-frames'() {
    const [dir, prefix] = a;
    for (const m of readJson(path.join(dir, 'plan.json')).marks) writeFileSync(path.join(dir, `${prefix}-${m.k}.png`), readFileSync(path.join(dir, 'keep', `f-${String(m.n).padStart(3, '0')}.png`)));
  },
  // Headless Chrome plays the same fight and is photographed at the plan's moments: base who dir.
  async chrome() {
    const [base, who, dir] = a;
    const { openChrome } = await import(new URL('../../test/fixtures/wb-page.mjs', import.meta.url).href);
    const { SCRIPT_MS } = await stand();
    const F = readJson(path.join(dir, 'facts.json')), plan = readJson(path.join(dir, 'plan.json')).marks;
    const c = await openChrome();
    try {
      await c.send('Emulation.setDeviceMetricsOverride', { width: F.iw, height: F.ih, deviceScaleFactor: F.dpr, mobile: true, screenWidth: F.sw, screenHeight: F.sh });
      await c.send('Emulation.setUserAgentOverride', { userAgent: F.ua, platform: 'iPhone' });
      await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      const t0 = Date.now();
      await c.send('Page.navigate', { url: `${base}/?who=${encodeURIComponent(who)}` });
      if (!(await waitFor(async () => markOf(await log(base), who, 'boot', t0), 60000))) throw new Error('the page in Chrome never booted');
      const t1 = Date.now();
      await get(base, `/__stand/go?cue=join&who=${encodeURIComponent(who)}`);
      const j = await waitFor(async () => joinOf(await log(base), who, t1), 30000, 50);
      if (!j) throw new Error('the page in Chrome never joined');
      const shots = [];
      for (const p of [...plan].sort((x, y) => x.off - y.off)) {
        const w = j.at + p.off - Date.now(); if (w > 0) await sleep(w);
        const s0 = Date.now(), r = await c.send('Page.captureScreenshot', { format: 'png' }), s1 = Date.now();
        writeFileSync(path.join(dir, `chrome-${p.k}.png`), Buffer.from(r.data, 'base64'));
        shots.push({ k: p.k, want: p.off, from: s0 - j.at, to: s1 - j.at });
      }
      const rest = j.at + SCRIPT_MS - Date.now(); if (rest > 0) await sleep(rest);
      writeFileSync(path.join(dir, 'chrome.json'), JSON.stringify({ J: j.at, shots, errors: c.errors }, null, 1));
      if (c.errors.length) console.log('page errors in Chrome: ' + c.errors.join(' | '));
    } finally { c.close(); }
  },
  // Each Safari frame beside Chrome's: dir safariWho chromeWho logFile. Prints report rows; exit 1 on a miss.
  // The score card's mark (kind card) is compared only inside the card's own
  // box as Safari's page reported it at that mark (ruling C10-N33 (1)): around
  // the card, headless Chrome draws the backdrop of a backdrop-filter wrongly
  // under the shim's 90 degree turn, a Chrome fault, so only the card itself
  // is a fair picture to hold Safari to. The bound stays 6. Every other mark
  // is compared over the whole page, and the registration below uses every
  // mark's whole page, as before.
  async compare() {
    const [dir, sw, cw, logFile] = a;
    const { MARKS } = await stand();
    const BOUND = 6;
    const F = readJson(path.join(dir, 'facts.json')), P = readJson(path.join(dir, 'plan.json')), plan = P.marks, L = readJson(logFile);
    const k = Math.round(F.dpr), sJ = L.joins.filter((j) => j.who === sw).at(-1), cJ = L.joins.filter((j) => j.who === cw).at(-1);
    const rows = [];
    let bad = 0;
    const frame = (n) => readPng(path.join(dir, 'keep', `f-${String(n).padStart(3, '0')}.png`));
    const pics = plan.map((p) => {
      const Cc = readPng(path.join(dir, `chrome-${p.k}.png`)), cand = new Map();
      for (let t = -P.spread; t <= P.spread; t++) { const S = frame(p.n + t); cand.set(t, { A: box(S, k), A4: box(S, 4 * k) }); }
      return { p, cand, B: box(Cc, k), B4: box(Cc, 4 * k) };
    });
    // REGISTRATION, once per recording. Where the page sits in the screen
    // recording (under the status bar, above Safari's own bar): the one row
    // offset that fits every mark best, coarse (4 CSS px) then to the CSS
    // pixel, on the recording's own clock. Then the recording's clock: the
    // one frame offset within the spread that fits every mark best.
    const A0 = pics[0].cand.get(0).A, span = A0.h - pics[0].B.h;
    const fit = (t, d, coarse) => pics.reduce((s, x) => { const c = x.cand.get(t); return s + sum3(coarse ? mad(c.A4, x.B4, d) : mad(c.A, x.B, d)); }, 0);
    const rows4 = (t) => { let b = 0, bs = Infinity; for (let d = 0; d <= Math.floor(span / 4); d++) { const s = fit(t, d, true); if (s < bs) { bs = s; b = d; } } let dy = 0; bs = Infinity; for (let d = Math.max(0, b * 4 - 4); d <= Math.min(span, b * 4 + 4); d++) { const s = fit(t, d, false); if (s < bs) { bs = s; dy = d; } } return dy; };
    let dy = rows4(0), dt = 0, bestT = Infinity;
    for (let t = -P.spread; t <= P.spread; t++) { const s = fit(t, dy, false); if (s < bestT) { bestT = s; dt = t; } }
    if (dt) dy = rows4(dt);
    const step = 1000 / P.fps;
    rows.push(`- page found ${dy} CSS px down the Safari screen (screen ${A0.w}x${A0.h}, page ${pics[0].B.w}x${pics[0].B.h} CSS px, dpr ${F.dpr}); recording clock registered at ${dt >= 0 ? '+' : ''}${dt * step} ms (searched ${-P.spread * step} to +${P.spread * step})`);
    rows.push('', '| mark | kind | Safari frame at (ms after join) | Chrome shot at | compared over | mean abs diff R / G / B | Safari | Chrome | result |', '|---|---|---|---|---|---|---|---|---|');
    const shots = readJson(path.join(dir, 'chrome.json')).shots;
    for (const x of pics) {
      const { p } = x, m = MARKS.find((q) => q.k === p.k);
      x.A = x.cand.get(dt).A;
      writeFileSync(path.join(dir, `safari-${p.k}.png`), readFileSync(path.join(dir, 'keep', `f-${String(p.n + dt).padStart(3, '0')}.png`)));
      const sm = sJ && markOf(L, sw, p.k, sJ.at), cm = cJ && markOf(L, cw, p.k, cJ.at);
      // The card mark: Safari's card box, in CSS px of the page, which is
      // the frame B is in; it lies on the recording dy rows down, as every
      // mark's page does. Refused, never passed, when it is missing, empty,
      // off the page, or off the recording once laid there.
      let R = null, over = 'the page', refused = '';
      if (m.kind === 'card') {
        R = regionOf(sm && sm.boxes ? sm.boxes.card : null, x.B.w, x.B.h);
        if (!R.why && (R.y0 + dy < 0 || R.y1 + dy > x.A.h || R.x1 > x.A.w)) R = { why: `the card box lies off the ${x.A.w}x${x.A.h} recording` };
        if (R.why) { refused = R.why; R = null; over = 'no region'; } else over = `the card [${R.x0},${R.y0},${R.x1},${R.y1}]`;
      }
      const d = refused ? [Infinity, Infinity, Infinity] : mad(x.A, x.B, dy, R);
      const sWhy = refused || shows(sm, m.kind), cWhy = shows(cm, m.kind);
      const shot = shots.find((s) => s.k === p.k);
      const ok = !refused && d.every((v) => v <= BOUND) && !sWhy && !cWhy;
      if (!ok) bad++;
      rows.push(`| ${p.k} | ${m.kind} | ${Math.round(p.off + dt * step)} (mark ${p.at}) | ${shot ? `${shot.from}-${shot.to}` : '?'} | ${over} | ${d.map((v) => v.toFixed(2)).join(' / ')} | ${sWhy || 'ok'} | ${cWhy || 'ok'} | ${ok ? 'ok' : 'FAIL'} |`);
      // Side by side for a person: Safari's page, Chrome's, and their difference times four.
      const W = x.B.w, Hh = x.B.h, out = new Float32Array(W * 3 * Hh * 3);
      for (let y = 0; y < Hh; y++) for (let xx = 0; xx < W; xx++) for (let ch = 0; ch < 3; ch++) {
        const sa = x.A.px[((y + dy) * x.A.w + xx) * 3 + ch], cb = x.B.px[(y * W + xx) * 3 + ch], o = (y * W * 3 + xx) * 3 + ch;
        out[o] = sa; out[o + W * 3] = cb; out[o + 2 * W * 3] = Math.min(255, Math.abs(sa - cb) * 4);
      }
      writePng(path.join(dir, `pair-${p.k}.png`), W * 3, Hh, out);
    }
    console.log(rows.join('\n'));
    process.exit(bad ? 1 : 0);
  },
  // The Safari facts at the score card's mark (ruling C10-N33 (1)): the
  // card, CONTINUE and the player list each lie inside the page a player can
  // see, every box within 0..innerWidth across and 0..visualViewport.height
  // down, in the page's own frame (the shim's turn is in the boxes). One
  // line per fact, "ok<TAB>text" or "FAIL<TAB>text", which sim-run.sh makes
  // a check each; a missing report or box is a FAIL, never skipped:
  // logFile who. Exit 1 when any fact failed.
  'page-facts'() {
    const [logFile, who] = a;
    const L = readJson(logFile), J = L.joins.filter((j) => j.who === who).at(-1);
    const marks = L.marks.filter((m) => m.who === who && J && m.got > J.at && m.kind === 'card');
    const lines = [];
    if (!J) lines.push(['FAIL', `${who} never joined, so there is no score card to read`]);
    else if (!marks.length) lines.push(['FAIL', `${who} reported no score card mark`]);
    for (const m of marks) {
      const W = m.iw, H = Array.isArray(m.vv) ? m.vv[3] : NaN;
      if (!(Number.isFinite(W) && W > 0 && Number.isFinite(H) && H > 0)) { lines.push(['FAIL', `${m.k}: the visible page's size is unknown (innerWidth ${W}, visualViewport ${JSON.stringify(m.vv)})`]); continue; }
      for (const [key, name] of [['card', 'the score card'], ['go', 'CONTINUE'], ['list', 'the player list']]) {
        const b = m.boxes ? m.boxes[key] : null;
        const r = b ? b.map((v) => Math.round(v * 10) / 10) : null;
        if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) lines.push(['FAIL', `${m.k}: ${name} was not on the page`]);
        else if (!(b[2] > b[0] && b[3] > b[1])) lines.push(['FAIL', `${m.k}: ${name}'s box ${JSON.stringify(r)} is empty`]);
        else if (b[0] >= 0 && b[1] >= 0 && b[2] <= W && b[3] <= H) lines.push(['ok', `${m.k}: ${name} ${JSON.stringify(r)} lies inside the visible page 0..${W} x 0..${H}`]);
        else lines.push(['FAIL', `${m.k}: ${name} ${JSON.stringify(r)} leaves the visible page 0..${W} x 0..${H}`]);
      }
    }
    for (const [res, text] of lines) console.log(res + '\t' + text);
    process.exit(lines.some(([res]) => res !== 'ok') ? 1 : 0);
  },
  // The app's own reports at the marks of its fight: logFile who J.
  async 'app-check'() {
    const [logFile, who, J] = a;
    const { MARKS } = await stand();
    const L = readJson(logFile);
    let bad = 0;
    const rows = ['| mark | kind | reported at (ms after join) | boss | result |', '|---|---|---|---|---|'];
    for (const m of MARKS) {
      const r = markOf(L, who, m.k, +J), why = shows(r, m.kind);
      if (why) bad++;
      rows.push(`| ${m.k} | ${m.kind} | ${r ? r.got - J : '-'} | ${r && r.name ? r.name : '-'} | ${why || 'ok'} |`);
    }
    console.log(rows.join('\n'));
    process.exit(bad ? 1 : 0);
  },
  // The stand's host and page driver into the app's copy of config.js: file host base who.
  async 'patch-config'() {
    const [file, host, base, who] = a;
    const { DRIVER_JS } = await stand();
    const s = readFileSync(file, 'utf8'), line = "window.CC_NATIVE_HOST = 'tanks.abarabrothers.com';";
    if (s.split(line).length !== 2) throw new Error(file + ' has not exactly one ' + line);
    writeFileSync(file, s.replace(line, `window.CC_NATIVE_HOST = '${host}';`)
      + `\n// sim-run.sh (task C24): the stand's page driver, in this scratch build only.\nwindow.__STAND_BASE = '${base}';\nwindow.__STAND_WHO = '${who}';\n${DRIVER_JS}`);
  },
  // Mean brightness (0-255) of each screenshot: a system alert dims the app behind it.
  luma() { console.log(a.map((f) => { const p = readPng(f); let s = 0; for (let i = 0; i < p.px.length; i += 4) s += 0.2126 * p.px[i] + 0.7152 * p.px[i + 1] + 0.0722 * p.px[i + 2]; return `${path.basename(f)} ${(s / (p.w * p.h)).toFixed(1)}`; }).join(', ')); },
};
if (!Object.prototype.hasOwnProperty.call(C, cmd)) { console.error('sim-help.mjs: no command ' + cmd); process.exit(2); }
Promise.resolve(C[cmd]()).catch((e) => { console.error('sim-help.mjs ' + cmd + ': ' + ((e && e.stack) || e)); process.exit(1); });
