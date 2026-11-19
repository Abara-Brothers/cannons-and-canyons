#!/usr/bin/env bash
# tools/worldboss/sim-run.sh -- the World Boss simulator run (spec 12.5, task C24).
#
# What it shows, on an iPhone 17 simulator and an iPhone SE one ("WB SE",
# made here when it is missing):
#   1. Safari plays the scripted fight of tools/worldboss/stand.mjs --script
#      from the join through the merge, the finale and the score card, with
#      the screen recorded. At the ten marks of stand.mjs the recording's
#      frame is set beside headless Chrome playing the same fight at the same
#      moment after its own join, at the same page size, pixel ratio and user
#      agent: the HUD is up, the boss is inside the view, and the mean
#      absolute difference of each colour channel is 6 or less. Two things
#      are registered once per recording, never per mark: where the page
#      sits on the screen (under the status bar) and the recording's clock
#      (simctl says when it started only to about a frame or two, so the
#      offset from -300 to +300 ms that fits all ten marks best is taken).
#   2. The native app, built for the simulator from this checkout with its
#      game server pointed at a local TLS stand: no notification prompt at
#      launch, a scripted fight through the merge and the finale (a
#      recording, and the page's own report at every mark), then, launched
#      again, the bell opens the alerts sheet and its Turn on brings up the
#      system prompt (screenshots, which a person looks at: nothing here can
#      read a system alert). The prompt comes last because nothing here can
#      answer it, and an unanswered one stays over the app.
#
# Usage: bash tools/worldboss/sim-run.sh [OUT_DIR]
#   Everything it makes goes in OUT_DIR (or $SIM_OUT): recordings, frames,
#   screenshots, logs, the build and report.md. It must be outside the repo
#   (a session scratchpad); the default is a new folder under $TMPDIR.
#   It exits 0 only when every check passed.
#
# What it never does: download or install anything (the app's Swift packages
# come from the copy Xcode already holds, with package resolution switched
# off; when there is none the native part is reported as not run), touch a
# physical device, add a certificate to the Mac's own keychain (the stand's
# local CA goes into the simulators' keychains only), or reach a host other
# than 127.0.0.1 (headless Chrome runs with house rule 25's resolver flag; the
# app's cloud is config.js's dormant /no-cloud because its host is not the
# live one). The one file outside OUT_DIR it changes is the ignored
# ios/App/App/public/config.js (the native host, and the stand's page driver
# appended): `npx cap copy ios` puts it back as soon as the app is built and
# again on the way out, whatever happened.
#
# Landscape: simctl cannot turn a simulator, so the devices stay upright.
# Safari then shows the game as a phone held upright does, turned landscape
# by the game's own rotation shim (styles.css); the app, landscape-only by its
# Info.plist, lays itself out landscape on the upright device.
#
# Written for the bash 3.2 macOS ships: no associative arrays, no mapfile.
set -o pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
OUT="${1:-${SIM_OUT:-${TMPDIR:-/tmp}/cc-sim-run-$(date +%Y%m%d-%H%M%S)}}"
mkdir -p "$OUT" || exit 2
OUT="$(cd "$OUT" && pwd -P)"
case "$OUT/" in "$ROOT/"*) echo "sim-run: OUT_DIR must be outside the repo, not $OUT" >&2; exit 2 ;; esac

STAMP="$(date +%H%M%S)"
REPORT="$OUT/report.md"
H="$OUT/h.mjs"
CFG="$ROOT/ios/App/App/public/config.js"
BUNDLE=com.abarabrothers.cannonsandcanyons
SE_TYPE=com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation
FPS=10         # frames a second pulled from a Safari recording (one every 100 ms)
SPREAD=3       # the recording's clock is registered within +-SPREAD frames
APP_FPS=2      # and from the app's, which is only looked at
FAILS=0
PIDS=""        # the stands this run started
REC=""         # the recording running now
SLEEPER=""     # the wait running now
CFG_DIRTY=0
BOOTED=""      # simulators this run booted, shut down on the way out

say() { printf '%s\n' "$*" | tee -a "$REPORT"; }
fail() { FAILS=$((FAILS + 1)); say "- FAIL: $*"; }
now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000'; }
# Waits in the background so a TERM or INT ends the run at once (bash runs a
# trap only between commands, and `wait` is one it can break).
sleep_until() { perl -MTime::HiRes=time,sleep -e 'my $d = $ARGV[0] / 1000 - time; sleep $d if $d > 0' "$1" & SLEEPER=$!; wait "$SLEEPER"; SLEEPER=""; }
hx() { ROOT="$ROOT" node "$H" "$@"; }
hxt() { ROOT="$ROOT" NODE_EXTRA_CA_CERTS="$CA" node "$H" "$@"; }
hostline() { say "- $1: battery $(pmset -g batt | grep -o '[0-9]*%; [^;]*' | head -1); lid $(ioreg -r -k AppleClamshellState -d 4 | grep -o '"AppleClamshellState" = [A-Za-z]*' | head -1 | sed 's/.*= //') (No = open); $(date '+%H:%M:%S')"; }
cap_copy() { (cd "$ROOT" && npx --no-install cap copy ios) >> "$OUT/cap-copy.log" 2>&1; }

cleanup() {
  [ -n "$SLEEPER" ] && kill "$SLEEPER" 2>/dev/null
  [ -n "$REC" ] && kill -INT "$REC" 2>/dev/null && wait "$REC" 2>/dev/null
  for p in $PIDS; do kill "$p" 2>/dev/null; done
  if [ "$CFG_DIRTY" = 1 ]; then cap_copy && CFG_DIRTY=0; fi
  for u in $BOOTED; do xcrun simctl shutdown "$u" >/dev/null 2>&1; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ---- the helper: JSON, the stand's log, Chrome, frames, the comparison ----------------------------
cat > "$H" <<'JS'
// sim-run.sh's helper (task C24). Written fresh by every run; not part of the game.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = process.env.ROOT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd, ...a] = process.argv.slice(2);
const stand = () => import(pathToFileURL(path.join(ROOT, 'tools/worldboss/stand.mjs')).href);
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
// Mean absolute difference of each channel, B laid on A dy rows down.
function mad(A, B, dy) {
  const s = [0, 0, 0], w = Math.min(A.w, B.w);
  let n = 0;
  for (let y = 0; y < B.h; y++) {
    const ay = y + dy; if (ay < 0 || ay >= A.h) continue;
    for (let x = 0; x < w; x++) { const p = (ay * A.w + x) * 3, q = (y * B.w + x) * 3; s[0] += Math.abs(A.px[p] - B.px[q]); s[1] += Math.abs(A.px[p + 1] - B.px[q + 1]); s[2] += Math.abs(A.px[p + 2] - B.px[q + 2]); n++; }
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
  // simctl list runtimes available -j on stdin: the iOS runtimes that list the SE, newest first.
  'se-runtimes'() {
    const j = JSON.parse(readFileSync(0, 'utf8'));
    const r = j.runtimes.filter((x) => x.isAvailable && /SimRuntime\.iOS-/.test(x.identifier) && (x.supportedDeviceTypes || []).some((t) => t.identifier === process.argv[3]));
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
    const { openChrome } = await import(pathToFileURL(path.join(ROOT, 'test/fixtures/wb-page.mjs')).href);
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
    rows.push('', '| mark | kind | Safari frame at (ms after join) | Chrome shot at | mean abs diff R / G / B | Safari | Chrome | result |', '|---|---|---|---|---|---|---|---|');
    const shots = readJson(path.join(dir, 'chrome.json')).shots;
    for (const x of pics) {
      const { p } = x, m = MARKS.find((q) => q.k === p.k);
      x.A = x.cand.get(dt).A;
      writeFileSync(path.join(dir, `safari-${p.k}.png`), readFileSync(path.join(dir, 'keep', `f-${String(p.n + dt).padStart(3, '0')}.png`)));
      const d = mad(x.A, x.B, dy);
      const sm = sJ && markOf(L, sw, p.k, sJ.at), cm = cJ && markOf(L, cw, p.k, cJ.at);
      const sWhy = shows(sm, m.kind), cWhy = shows(cm, m.kind);
      const shot = shots.find((s) => s.k === p.k);
      const ok = d.every((v) => v <= BOUND) && !sWhy && !cWhy;
      if (!ok) bad++;
      rows.push(`| ${p.k} | ${m.kind} | ${Math.round(p.off + dt * step)} (mark ${p.at}) | ${shot ? `${shot.from}-${shot.to}` : '?'} | ${d.map((v) => v.toFixed(2)).join(' / ')} | ${sWhy || 'ok'} | ${cWhy || 'ok'} | ${ok ? 'ok' : 'FAIL'} |`);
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
if (!C[cmd]) { console.error('h.mjs: no command ' + cmd); process.exit(2); }
Promise.resolve(C[cmd]()).catch((e) => { console.error('h.mjs ' + cmd + ': ' + ((e && e.stack) || e)); process.exit(1); });
JS

# Start a stand; its JSON line lands in $OUT/<name>.out.
start_stand() {
  local name="$1"; shift
  node "$ROOT/tools/worldboss/stand.mjs" "$@" --scratch "$OUT/$name" > "$OUT/$name.out" 2> "$OUT/$name.err" &
  PIDS="$PIDS $!"
  local i=0
  while [ $i -lt 150 ]; do grep -q '"ready":true' "$OUT/$name.out" 2>/dev/null && return 0; sleep 0.1; i=$((i + 1)); done
  return 1
}
# Start recording $1's screen into $2: REC is the recorder, R0 the moment it
# said it started (ms). Not to be called inside $(...): REC would be lost and
# the substitution would wait for the recorder.
record() {
  xcrun simctl io "$1" recordVideo --codec=h264 --force "$2" > /dev/null 2> "$2.err" &
  REC=$!
  R0="$(perl -MTime::HiRes=time,sleep -e 'my ($f) = @ARGV; my $t0 = time; while (time - $t0 < 20) { if (open my $h, "<", $f) { local $/; my $s = <$h>; if ($s =~ /Recording started/) { printf "%d\n", time * 1000; exit 0 } } sleep 0.02 } exit 1' "$2.err")"
}
stop_recording() { [ -n "$REC" ] && kill -INT "$REC" 2>/dev/null && wait "$REC" 2>/dev/null; REC=""; }
# Boot a simulator if it is not up, and remember that this run did.
boot() {
  local u="$1" state="$2"
  if [ "$state" != "Booted" ]; then BOOTED="$BOOTED $u"; xcrun simctl boot "$u" >/dev/null 2>&1; fi
  xcrun simctl bootstatus "$u" >/dev/null 2>&1
}
# Keep the recording frames the plan names (in <dir>/keep), drop the rest.
keep_frames() {
  local dir="$1" n f
  rm -rf "$dir/keep"; mkdir -p "$dir/keep"
  for n in $2; do
    f="$dir/frames/f-$(printf %03d "$n").png"
    if [ -f "$f" ]; then mv "$f" "$dir/keep/"; else rm -rf "$dir/frames"; return 1; fi
  done
  rm -rf "$dir/frames"
}

# ---- 1. Safari beside headless Chrome -----------------------------------------------------------------
safari_run() {
  local tag="$1" u="$2" who="$1-$STAMP" d="$OUT/$1" t0 t1 J R0 picks
  mkdir -p "$d"
  say ""; say "### Safari on $tag ($u)"; hostline "start"
  xcrun simctl terminate "$u" com.apple.mobilesafari >/dev/null 2>&1
  t0="$(now_ms)"
  xcrun simctl openurl "$u" "$BASE/?who=$who" || { fail "$tag: Safari would not open the stand"; return; }
  if ! hx wait-mark "$BASE" "$who" boot "$t0" 90000 > "$d/facts.json"; then
    xcrun simctl io "$u" screenshot "$d/boot-fail.png" >/dev/null 2>&1
    fail "$tag: the page never started in Safari (screen: $d/boot-fail.png)"; return
  fi
  say "- page: $(node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`${f.iw}x${f.ih} CSS px at dpr ${f.dpr} on a ${f.sw}x${f.sh} screen; ${f.ua}`)' "$d/facts.json")"
  sleep 1
  record "$u" "$d/safari.mov" || { stop_recording; fail "$tag: the recording never started"; return; }
  t1="$(now_ms)"
  hx cue "$BASE" join "$who" > /dev/null
  J="$(hx wait-join "$BASE" "$who" "$t1" 30000)" || { stop_recording; fail "$tag: Safari never joined the fight"; return; }
  sleep_until $((J + SCRIPT_MS + 1000))
  stop_recording
  xcrun simctl terminate "$u" com.apple.mobilesafari >/dev/null 2>&1
  say "- recorded from the join through the card: $d/safari.mov (recording began $((J - R0)) ms before the join)"
  swift "$ROOT/tools/shots/frames.swift" "$d/safari.mov" "$d/frames" f "$FPS" > "$d/frames.log" 2>&1 || { fail "$tag: frames.swift failed (see $d/frames.log)"; return; }
  picks="$(hx plan "$d" "$J" "$R0" "$FPS" "$SPREAD")"
  keep_frames "$d" "$picks" || { fail "$tag: the recording is short of a mark"; return; }
  hostline "Chrome capture"
  hx chrome "$BASE" "chrome-$who" "$d" > "$d/chrome.log" 2>&1 || { fail "$tag: the Chrome capture failed (see $d/chrome.log)"; return; }
  [ -s "$d/chrome.log" ] && say "- $(cat "$d/chrome.log")"
  hx save-log "$BASE" "$d/stand-log.json"
  hx compare "$d" "$who" "chrome-$who" "$d/stand-log.json" > "$d/compare.md" 2>&1
  local rc=$?
  cat "$d/compare.md" >> "$REPORT"; cat "$d/compare.md"
  [ $rc = 0 ] || fail "$tag: a mark missed its bound (table above)"
  rm -rf "$d/keep"
  say "- side by side (Safari, Chrome, difference x4): $d/pair-m01.png ... $d/pair-m10.png"
  hostline "end"
}

# ---- 2. the native app --------------------------------------------------------------------------------
build_app() {
  say ""; say "### The native app: build"
  cap_copy || { fail "npx cap copy ios failed (see $OUT/cap-copy.log)"; return 1; }
  start_stand stand-tls --script --tls || { fail "the TLS stand never started (see $OUT/stand-tls.err)"; return 1; }
  TBASE="$(hx field "$OUT/stand-tls.out" url)"; TPORT="$(hx field "$OUT/stand-tls.out" port)"; CA="$(hx field "$OUT/stand-tls.out" ca)"
  say "- TLS stand: $TBASE (local CA $CA)"
  local spm="" p
  for p in "$HOME"/Library/Developer/Xcode/DerivedData/App-*/SourcePackages; do [ -d "$p/checkouts/capacitor-swift-pm" ] && spm="$p" && break; done
  if [ -z "$spm" ]; then say "- NOT RUN: Xcode holds no copy of the app's Swift packages; fetching them is a download (owner step)"; return 1; fi
  rm -rf "$OUT/spm" && cp -R "$spm" "$OUT/spm"
  CFG_DIRTY=1
  hx patch-config "$CFG" "127.0.0.1:$TPORT" "$TBASE" "$APPWHO" || { fail "could not point config.js at the stand"; return 1; }
  hostline "xcodebuild"
  xcodebuild -project "$ROOT/ios/App/App.xcodeproj" -scheme App -sdk iphonesimulator -configuration Debug \
    -destination "platform=iOS Simulator,id=$U_IP17" -derivedDataPath "$OUT/dd" -clonedSourcePackagesDirPath "$OUT/spm" \
    -disableAutomaticPackageResolution -onlyUsePackageVersionsFromResolvedFile -skipPackageUpdates build > "$OUT/xcodebuild.log" 2>&1
  local rc=$?
  cap_copy && CFG_DIRTY=0
  if grep -Eq '(Fetching|Cloning|Downloading) ' "$OUT/xcodebuild.log"; then fail "xcodebuild fetched something (an owner step), see $OUT/xcodebuild.log"; return 1; fi
  [ $rc = 0 ] || { fail "xcodebuild failed ($rc): $(grep -m3 -E 'error:' "$OUT/xcodebuild.log" | tr '\n' ' ') (see $OUT/xcodebuild.log)"; return 1; }
  APP="$OUT/dd/Build/Products/Debug-iphonesimulator/App.app"
  grep -q "CC_NATIVE_HOST = '127.0.0.1:$TPORT'" "$APP/public/config.js" || { fail "the built app does not carry the stand's host"; return 1; }
  say "- built from this checkout with no package fetch: $APP"
  return 0
}

app_run() {
  local tag="$1" u="$2" d="$OUT/$1/app" t0 J R0 m picks
  mkdir -p "$d"
  say ""; say "### The native app on $tag ($u)"; hostline "start"
  xcrun simctl keychain "$u" add-root-cert "$CA" || { fail "$tag: the local CA would not go into the simulator's keychain"; return; }
  xcrun simctl uninstall "$u" "$BUNDLE" >/dev/null 2>&1
  xcrun simctl install "$u" "$APP" || { fail "$tag: install failed"; return; }
  # The first launch: home, and no prompt.
  t0="$(now_ms)"
  xcrun simctl launch "$u" "$BUNDLE" >/dev/null || { fail "$tag: launch failed"; return; }
  if ! hxt wait-mark "$TBASE" "$APPWHO" boot "$t0" 90000 > "$d/boot.json"; then
    xcrun simctl io "$u" screenshot "$d/boot-fail.png" >/dev/null 2>&1
    fail "$tag: the app never reached home connected to the stand (screen: $d/boot-fail.png)"; return
  fi
  sleep 3
  xcrun simctl io "$u" screenshot "$d/launch.png" >/dev/null 2>&1
  say "- first launch, home (to look at: no prompt): $d/launch.png"
  # The scripted fight, recorded.
  record "$u" "$d/fight.mov" || { stop_recording; fail "$tag: the recording never started"; return; }
  t0="$(now_ms)"; hxt cue "$TBASE" join "$APPWHO" > /dev/null
  J="$(hxt wait-join "$TBASE" "$APPWHO" "$t0" 30000)" || { stop_recording; fail "$tag: the app never joined the fight"; return; }
  sleep_until $((J + SCRIPT_MS + 1000))
  stop_recording
  say "- the scripted fight, join through card: $d/fight.mov"
  hxt save-log "$TBASE" "$d/stand-log.json"
  hx app-check "$d/stand-log.json" "$APPWHO" "$J" > "$d/app-check.md" 2>&1
  local rc=$?
  cat "$d/app-check.md" >> "$REPORT"; cat "$d/app-check.md"
  [ $rc = 0 ] || fail "$tag: the app missed a mark (table above)"
  if swift "$ROOT/tools/shots/frames.swift" "$d/fight.mov" "$d/frames" f "$APP_FPS" > "$d/frames.log" 2>&1; then
    picks="$(hx plan "$d" "$J" "$R0" "$APP_FPS" 0)"
    keep_frames "$d" "$picks" && hx name-frames "$d" fight && rm -rf "$d/keep" && say "- frames at the marks: $d/fight-m01.png ... $d/fight-m10.png"
  fi
  # Launched again: the bell, its sheet, and Turn on's system prompt, last
  # because nothing here can answer it.
  xcrun simctl terminate "$u" "$BUNDLE" >/dev/null 2>&1
  t0="$(now_ms)"
  xcrun simctl launch "$u" "$BUNDLE" >/dev/null || { fail "$tag: the second launch failed"; return; }
  hxt wait-mark "$TBASE" "$APPWHO" boot "$t0" 90000 > /dev/null || { fail "$tag: the app never came back home on the second launch"; return; }
  sleep 2
  xcrun simctl io "$u" screenshot "$d/relaunch.png" >/dev/null 2>&1
  t0="$(now_ms)"; hxt cue "$TBASE" bell "$APPWHO" > /dev/null
  m="$(hxt wait-mark "$TBASE" "$APPWHO" bell "$t0" 30000)" || { fail "$tag: the bell was never pressed"; return; }
  case "$m" in *'"sheet":true'*) ;; *) fail "$tag: the bell did not open the alerts sheet" ;; esac
  sleep 1
  xcrun simctl io "$u" screenshot "$d/sheet.png" >/dev/null 2>&1
  t0="$(now_ms)"; hxt cue "$TBASE" turnon "$APPWHO" > /dev/null
  m="$(hxt wait-mark "$TBASE" "$APPWHO" turnon "$t0" 30000)" || { fail "$tag: Turn on was never pressed"; return; }
  case "$m" in *'"ok":true'*) ;; *) fail "$tag: the sheet had no Turn on" ;; esac
  sleep 3
  xcrun simctl io "$u" screenshot "$d/prompt.png" >/dev/null 2>&1
  say "- launched again (to look at: no prompt) $d/relaunch.png; the bell's sheet $d/sheet.png; after Turn on (the system prompt) $d/prompt.png"
  say "- brightness (a system alert dims what is behind it): $(hx luma "$d/launch.png" "$d/relaunch.png" "$d/sheet.png" "$d/prompt.png")"
  xcrun simctl terminate "$u" "$BUNDLE" >/dev/null 2>&1
  xcrun simctl uninstall "$u" "$BUNDLE" >/dev/null 2>&1
  # The unanswered prompt stays over everything on the simulator, app gone or
  # not, until it restarts: shut it down, and boot it again if it was up
  # before this run.
  xcrun simctl shutdown "$u" >/dev/null 2>&1
  case " $BOOTED " in *" $u "*) ;; *) xcrun simctl boot "$u" >/dev/null 2>&1; xcrun simctl bootstatus "$u" >/dev/null 2>&1 ;; esac
  hostline "end"
}

# ---- the run --------------------------------------------------------------------------------------------
: > "$REPORT"
T_START="$(date '+%Y-%m-%d %H:%M:%S')"
say "# World Boss simulator run, $T_START"
say ""
say "- out: $OUT"
say "- $(xcodebuild -version 2>/dev/null | head -1); $(sw_vers -productName) $(sw_vers -productVersion)"
hostline "run start"
SCRIPT_MS="$(hx const SCRIPT_MS)"
APPWHO="app-$STAMP"

devs() { xcrun simctl list devices available -j | hx pick-devices; }
LINE_IP17="$(devs | awk '$1 == "IP17"')"
LINE_SE="$(devs | awk '$1 == "SE"')"
if [ -z "$LINE_SE" ]; then
  for rt in $(xcrun simctl list runtimes available -j | ROOT="$ROOT" node "$H" se-runtimes "$SE_TYPE"); do
    if xcrun simctl create "WB SE" "$SE_TYPE" "$rt" > "$OUT/se-create.out" 2> "$OUT/se-create.err"; then say "- WB SE: made on $rt ($(cat "$OUT/se-create.out"))"; break; fi
    say "- WB SE: $rt refused it: $(tr '\n' ' ' < "$OUT/se-create.err")"
  done
  LINE_SE="$(devs | awk '$1 == "SE"')"
  [ -z "$LINE_SE" ] && say "- WB SE: NOT RUN (no runtime here would make an iPhone SE simulator); the run goes on with the iPhone 17 alone"
fi
[ -z "$LINE_IP17" ] && { fail "no iPhone 17 simulator here"; exit 1; }
set -- $LINE_IP17; U_IP17="$2"; S_IP17="$4"; say "- iPhone 17: $2 ($3)"
U_SE=""; if [ -n "$LINE_SE" ]; then set -- $LINE_SE; U_SE="$2"; S_SE="$4"; say "- WB SE: $2 ($3)"; fi

start_stand stand --script || { fail "the stand never started (see $OUT/stand.err)"; exit 1; }
BASE="$(hx field "$OUT/stand.out" url)"
say "- stand: $BASE (scripted fight, ${SCRIPT_MS} ms from the join)"

boot "$U_IP17" "$S_IP17"
safari_run ip17 "$U_IP17"
if [ -n "$U_SE" ]; then
  if boot "$U_SE" "$S_SE"; then safari_run se "$U_SE"; else fail "WB SE would not boot"; U_SE=""; fi
fi

if build_app; then
  app_run ip17 "$U_IP17"
  [ -n "$U_SE" ] && app_run se "$U_SE"
fi

# The bundle back to the checkout's own files.
cap_copy && CFG_DIRTY=0
if cmp -s "$ROOT/public/config.js" "$CFG"; then say ""; say "- ios/App/App/public/config.js is the checkout's again (npx cap copy ios)"; else fail "ios/App/App/public/config.js still differs from public/config.js"; fi

T_END="$(date '+%Y-%m-%d %H:%M:%S')"
hostline "run end"
SLEEPS="$(pmset -g log | awk -v a="$T_START" -v b="$T_END" '{ t = $1 " " $2 } t >= a && t <= b && ($4 == "Sleep" || $4 == "DarkWake")' | head -5)"
if [ -n "$SLEEPS" ]; then fail "the Mac slept during the run, so its timings are not to be trusted: $SLEEPS"; else say "- no Sleep or DarkWake in pmset -g log between $T_START and $T_END"; fi
say ""
if [ "$FAILS" = 0 ]; then say "RESULT: every check passed"; else say "RESULT: $FAILS check(s) failed"; fi
[ "$FAILS" = 0 ]
