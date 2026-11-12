// Cannons & Canyons -- WORLD BOSS preview kit (shared by the five boss modules).
//
// PREVIEW ART ONLY. A classic script: load it BEFORE the boss-*.js modules. It gives
// every boss the same in-frame HUD and the same "size with the crowd" view, so the
// five read as one family:
//   WB_KIT.tag(ctx, w, h, spec)       top-left caption: { a, b, sub, hp, level, mega }
//                                     a = level-coloured lead ("PHASE 1"), b = white title,
//                                     sub = small second line, hp 0..1 = boss bar with the
//                                     66% / 33% phase ticks. Returns its rect {x0, y0, x1, y1}.
//   WB_KIT.callout(ctx, w, h, spec)   top-right attack callout while a telegraph runs:
//                                     { text, sub, a 0..1, kind 'attack' | 'info', level, reduced,
//                                       avoid: rect }  (drops below `avoid` on narrow frames)
//   WB_KIT.sizes(ctx, w, h, t, o, B)  the shared sizes view: a flat measuring deck over the
//                                     arena, a tank, then the boss at S, M and L with height
//                                     guides and the mega line. B = { id, level, name, draw,
//                                     portrait (extra draw args), heights? }. The guides follow
//                                     the REVISION 2 ladder in tank heights: B.heights, else the
//                                     module's exported WB_BOSSES[id].heights, else S 4.0, M 4.6,
//                                     L 5.2, MEGA 8.0.
//   WB_KIT.measure(id, draw, extra)   the figure's box in tank heights at size S (cached).
//   WB_KIT.ground(o, w, h, base)      the arena surface in px with gaps filled from the
//                                     nearest solid ground, plus solid(x0, x1) and snap(x, half).
// Modules fall back to their own drawing when the kit is not loaded. No emoji or glyph
// icons: the warning triangle is a canvas path. Every word is 12 CSS px or larger.
(function () {
  'use strict';
  const FONT = "Rajdhani, Barlow, system-ui, -apple-system, 'Segoe UI', sans-serif";
  const LEVEL = ['#eaf0ff', '#3ce88f', '#ffd23f', '#ff8a2e', '#ff4b4b', '#b46bff'];
  const MEGA = '#c9a6ff';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const c01 = (v) => clamp(v, 0, 1);
  const col = (lv) => LEVEL[lv] || LEVEL[0];
  const spacing = (ctx, px) => { try { ctx.letterSpacing = px + 'px'; } catch (e) { /* older canvas */ } };

  function rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  // the warning triangle (a canvas path, not a glyph): red with a dark bar and dot
  function hazard(ctx, cx, cy, r) {
    ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 1.08, cy + r * 0.82); ctx.lineTo(cx - r * 1.08, cy + r * 0.82); ctx.closePath();
    ctx.fillStyle = '#ff5a52'; ctx.fill();
    ctx.fillStyle = '#2a0606';
    ctx.fillRect(cx - r * 0.12, cy - r * 0.42, r * 0.24, r * 0.7);
    ctx.fillRect(cx - r * 0.12, cy + r * 0.42, r * 0.24, r * 0.22);
  }
  // a small level diamond for info callouts
  function diamond(ctx, cx, cy, r, c) {
    ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath();
    ctx.fillStyle = c; ctx.fill();
  }
  const pad = (h) => Math.max(6, Math.round(h * 0.022));

  // ---- top-left tag ------------------------------------------------------------------------
  function tag(ctx, w, h, spec) {
    spec = spec || {};
    const P = pad(h), compact = h < 250;
    const fs1 = clamp(Math.round(h * 0.042), 12, 20), fs2 = clamp(Math.round(h * 0.033), 12, 15);
    const lead = spec.mega ? MEGA : col(spec.level);
    const a = String(spec.a || ''), b = String(spec.b || ''), sub = compact ? '' : String(spec.sub || '');
    const hasBar = spec.hp != null && !compact;
    ctx.save();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.font = '700 ' + fs1 + 'px ' + FONT; spacing(ctx, Math.round(fs1 * 0.06));
    const wA = ctx.measureText(a).width, gap = a && b ? fs1 * 0.45 : 0;
    let wB = ctx.measureText(b).width;
    const maxW = w * (compact ? 0.62 : 0.56) - P * 3;
    let bTxt = b;
    while (bTxt.length > 3 && wA + gap + wB > maxW) { bTxt = bTxt.slice(0, -1); wB = ctx.measureText(bTxt + '.').width; }
    if (bTxt !== b) bTxt = bTxt.replace(/\s+$/, '') + '.';
    ctx.font = '600 ' + fs2 + 'px ' + FONT; spacing(ctx, 0);
    const wS = sub ? Math.min(maxW, ctx.measureText(sub).width) : 0;
    const inner = Math.max(wA + gap + wB, wS, hasBar ? 128 : 0);
    const lh1 = fs1 * 1.28, lh2 = sub ? fs2 * 1.3 : 0, bar = hasBar ? 10 : 0;
    const bw = inner + P * 2 + 3, bh = P * 1.5 + lh1 + lh2 + bar;
    const x = P, y = P;
    ctx.fillStyle = 'rgba(8,9,22,0.76)'; rrect(ctx, x, y, bw, bh, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = lead; ctx.fillRect(x, y + 5, 3, bh - 10);
    let yy = y + P * 0.75 + lh1 / 2;
    ctx.font = '700 ' + fs1 + 'px ' + FONT; spacing(ctx, Math.round(fs1 * 0.06));
    ctx.fillStyle = lead; ctx.fillText(a, x + P + 3, yy + 1);
    ctx.fillStyle = '#eef2ff'; ctx.fillText(bTxt, x + P + 3 + wA + gap, yy + 1);
    spacing(ctx, 0);
    if (sub) {
      yy += lh1 / 2 + lh2 / 2;
      ctx.font = '600 ' + fs2 + 'px ' + FONT; ctx.fillStyle = '#c9d2ee';
      let s = sub; while (s.length > 3 && ctx.measureText(s).width > maxW) s = s.slice(0, -2);
      // a cut line ends on a whole word with a full stop (never on a dangling comma)
      if (s !== sub) { const cut = s.lastIndexOf(' '); if (cut > 8) s = s.slice(0, cut); s = s.replace(/[\s,;:|+-]+$/, '') + '.'; }
      ctx.fillText(s, x + P + 3, yy + 1);
    }
    if (hasBar) {
      const bx = x + P + 3, by = y + P * 0.75 + lh1 + lh2 + 3, bww = bw - P * 2 - 3;
      ctx.fillStyle = '#262b42'; ctx.fillRect(bx, by, bww, 5);
      ctx.fillStyle = lead; ctx.fillRect(bx, by, bww * c01(spec.hp), 5);
      ctx.fillStyle = '#eef2ff'; ctx.fillRect(bx + bww * 0.66, by - 2, 2, 9); ctx.fillRect(bx + bww * 0.33, by - 2, 2, 9);
    }
    ctx.restore();
    return { x0: x, y0: y, x1: x + bw, y1: y + bh };
  }

  // the tag's bottom edge without drawing it (for modules that keep in-world words below it)
  function tagBottom(h, hasSub, hasBar) {
    const P = pad(h), compact = h < 250;
    const fs1 = clamp(Math.round(h * 0.042), 12, 20), fs2 = clamp(Math.round(h * 0.033), 12, 15);
    return P + P * 1.5 + fs1 * 1.28 + (hasSub && !compact ? fs2 * 1.3 : 0) + (hasBar && !compact ? 10 : 0);
  }

  // ---- top-right callout ----------------------------------------------------------------------
  function callout(ctx, w, h, spec) {
    spec = spec || {};
    const al = c01(spec.a == null ? 1 : spec.a);
    if (al <= 0.01 || !spec.text) return null;
    const P = pad(h), attack = spec.kind !== 'info';
    const fs = clamp(Math.round(h * 0.044), 12, 20), fs2 = clamp(Math.round(h * 0.031), 12, 14);
    const text = String(spec.text).toUpperCase();
    let sub = w >= 640 && h >= 250 && spec.sub ? String(spec.sub) : '';
    ctx.save();
    ctx.globalAlpha = al; ctx.globalCompositeOperation = 'source-over'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.font = '700 ' + fs + 'px ' + FONT; spacing(ctx, Math.round(fs * 0.08));
    const tw = ctx.measureText(text).width;
    spacing(ctx, 0);
    ctx.font = '600 ' + fs2 + 'px ' + FONT;
    let sw = sub ? ctx.measureText(sub).width : 0;
    const ih = fs * 1.05, inner = Math.max(tw + ih + P * 0.8, sw);
    if (inner + P * 2 > w * 0.5 && sub) { sub = ''; sw = 0; }
    const cw = Math.max(tw + ih + P * 0.8, sw) + P * 2, ch = fs * 1.85 + (sub ? fs2 * 1.35 : 0);
    let x = w - P - cw, y = P;
    const av = spec.avoid;
    if (av && x < av.x1 + P) y = av.y1 + P * 0.6;                 // narrow frame: a row under the tag
    if (!spec.reduced) y -= (1 - c01(al * 1.4)) * fs * 0.35;        // a small drop-in
    ctx.fillStyle = attack ? 'rgba(40,6,8,0.82)' : 'rgba(8,9,22,0.8)'; rrect(ctx, x, y, cw, ch, 6); ctx.fill();
    ctx.strokeStyle = attack ? 'rgba(255,90,80,0.95)' : col(spec.level); ctx.lineWidth = 1.5; ctx.stroke();
    const cy = y + fs * 0.95;
    if (attack) hazard(ctx, x + P + ih * 0.5, cy + 1, ih * 0.5);
    else diamond(ctx, x + P + ih * 0.5, cy, ih * 0.36, col(spec.level));
    ctx.font = '700 ' + fs + 'px ' + FONT; spacing(ctx, Math.round(fs * 0.08));
    ctx.fillStyle = attack ? '#ffe9e6' : '#eef2ff'; ctx.fillText(text, x + P + ih + P * 0.6, cy + 1);
    spacing(ctx, 0);
    if (sub) { ctx.font = '600 ' + fs2 + 'px ' + FONT; ctx.fillStyle = attack ? '#ffc2b8' : '#c9d2ee'; ctx.fillText(sub, x + P, y + fs * 1.85 + fs2 * 0.45); }
    ctx.restore();
    return { x0: x, y0: y, x1: x + cw, y1: y + ch };
  }

  // ---- the arena surface, gap-aware ---------------------------------------------------------------
  // o.ground(x01): a 0..1 value is a fraction of h; 1.05..1.5 is a GAP (Skyline roofs, Sky Citadel
  // islands); anything larger is px. Without o.ground the floor is flat at base * h.
  function ground(o, w, h, base) {
    const gf = o && typeof o.ground === 'function' ? o.ground : null;
    const raw = (x) => {
      if (!gf) return h * base;
      const v = +gf(clamp(x / w, 0, 1));
      if (!isFinite(v)) return h * base;
      if (v > 1.05 && v <= 1.5) return NaN;
      return v <= 1.05 ? v * h : v;
    };
    const step = Math.max(1, w / 400);
    const gy = (x) => {
      const v = raw(x); if (isFinite(v)) return v;
      for (let d = step; d < w; d += step) { const l = raw(x - d); if (isFinite(l)) return l; const r = raw(x + d); if (isFinite(r)) return r; }
      return h * base;
    };
    const solid = (x0, x1) => { for (let x = x0; x <= x1; x += step) if (!isFinite(raw(x))) return false; return isFinite(raw(x1)); };
    // the nearest x whose [x - half, x + half] is all solid (searching outward), else x
    const snap = (x, half) => {
      if (solid(x - half, x + half)) return x;
      for (let d = step; d < w * 0.5; d += step) {
        if (x - d - half >= 0 && solid(x - d - half, x - d + half)) return x - d;
        if (x + d + half <= w && solid(x + d - half, x + d + half)) return x + d;
      }
      return x;
    };
    return { raw, gy, solid, snap, hasGaps: !!gf && (() => { for (let x = 0; x <= w; x += step * 2) if (!isFinite(raw(x))) return true; return false; })() };
  }

  // ---- figure box (tank heights, size S, standing showcase pose) --------------------------------------
  const BOX = new Map();
  function measure(id, draw, extra) {
    const key = id;
    if (BOX.has(key)) return BOX.get(key);
    let box = { l: 1.4, r: 1.4, top: 2.9, bot: 0.1 };
    try {
      const c = document.createElement('canvas'), W = 640, H = 420, u = 40, x = 320, gy = 360;
      c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      let L = Infinity, R = -Infinity, T = Infinity, Bt = -Infinity;
      for (const t of [0, 1.7, 3.1]) {
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
        draw(g, Object.assign({ t, x, groundY: gy, u, face: 1, size: 'S', phase: 1, act: 'idle', hp: 1, reduced: true }, extra || {}));
        const d = g.getImageData(0, 0, W, H).data;
        for (let yy = 0; yy < H; yy += 2) for (let xx = 0; xx < W; xx += 2) {
          if (d[(yy * W + xx) * 4 + 3] > 40) { if (xx < L) L = xx; if (xx > R) R = xx; if (yy < T) T = yy; if (yy > Bt) Bt = yy; }
        }
      }
      if (isFinite(L)) box = { l: (x - L) / u, r: (R - x) / u, top: (gy - T) / u, bot: Math.max(0, (Bt - gy) / u) };
    } catch (e) { /* keep the default box */ }
    BOX.set(key, box);
    return box;
  }

  // ---- the shared sizes view ----------------------------------------------------------------------------
  const SIZES = [['S', 'S', '1-4 players'], ['M', 'M', '5-9 players'], ['L', 'L', '10-14 players']];
  // the size ladder in tank heights (REVISION 2, 2026-10-16: S 4.0, M 4.6, L 5.2, MEGA 8.0)
  const LADDER0 = Object.freeze({ S: 4.0, M: 4.6, L: 5.2, mega: 8.0 });
  function ladderOf(B) {
    const reg = window.WB_BOSSES && B && window.WB_BOSSES[B.id];
    const H = (B && B.heights) || (reg && reg.heights) || null;
    const pick = (k) => (H && isFinite(H[k]) && H[k] > 0 ? +H[k] : LADDER0[k]);
    return { S: pick('S'), M: pick('M'), L: pick('L'), mega: pick('mega') };
  }
  function neutralStage(ctx, w, h) {
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0e1f'); g.addColorStop(1, '#161c36');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  function sizes(ctx, w, h, t, o, B) {
    o = o || {};
    if (!(w > 10 && h > 10) || !B || typeof B.draw !== 'function') return;
    const red = !!o.reduced, lc = col(B.level), labels = o.labels !== false && o.hud !== false;
    const box = measure(B.id, B.draw, B.portrait);
    const compact = h < 250;
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
    if (typeof o.backdrop === 'function') { ctx.save(); o.backdrop(ctx, w, h, t, { view: 'sizes', phase: 1, dark: 0, reduced: red, lights: null }); ctx.restore(); }
    else neutralStage(ctx, w, h);
    // the flat measuring deck
    const deckY = Math.round(h * (compact ? 0.8 : 0.78));
    ctx.fillStyle = 'rgba(6,8,16,0.88)'; ctx.fillRect(0, deckY, w, h - deckY);
    ctx.fillStyle = lc; ctx.globalAlpha = 0.75; ctx.fillRect(0, deckY, w, 2); ctx.globalAlpha = 1;
    // fit: tank + S + M + L across the frame, L's top under the tag
    const topM = labels ? (compact ? h * 0.2 : h * 0.19) : h * 0.06;
    const LAD = ladderOf(B), mul = { S: 1, M: LAD.M / LAD.S, L: LAD.L / LAD.S }, sumM = mul.S + mul.M + mul.L;
    const span = box.l + box.r, tankW = 2.15;
    const uW = (w * 0.94) / (tankW + span * sumM + 0.55 * 4);
    const uH = (deckY - topM) / (Math.max(box.top, LAD.S) * mul.L);
    const uMega = labels ? (deckY - topM * 0.62) / LAD.mega : Infinity;     // keep the mega line in view
    const u = Math.max(4, Math.min(uW, uH, uMega, h * 0.16));
    const r = u / ((window.WB_TANK_INFO && window.WB_TANK_INFO.heightPerR) || 1.59);
    const used = u * (tankW + span * sumM + 0.55 * 3);
    let x = (w - used) / 2;
    // ruler ticks along the deck edge, one per tank height
    ctx.fillStyle = 'rgba(234,240,255,0.22)';
    for (let tx = x % u; tx < w; tx += u) ctx.fillRect(Math.round(tx), deckY + 2, 1, 5);
    const tankX = x + tankW * u * 0.5;
    x += tankW * u + 0.55 * u;
    const cols = SIZES.map((s) => { const m = mul[s[1]], cx = x + box.r * m * u; x += span * m * u + 0.55 * u; return { s, m, cx }; });
    // height guides (behind the figures)
    const fsN = clamp(Math.round(h * 0.034), 12, 15);
    ctx.save(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(159,216,255,0.7)';
    ctx.beginPath(); ctx.moveTo(tankX - u * 1.0, deckY - u + 0.5); ctx.lineTo(tankX + u * 1.0, deckY - u + 0.5); ctx.stroke();
    ctx.strokeStyle = lc; ctx.globalAlpha = 0.75;
    for (const c of cols) {
      const yy = Math.round(deckY - LAD.S * c.m * u) + 0.5, x0 = c.cx - box.r * c.m * u - u * 0.15, x1 = c.cx + box.l * c.m * u + u * 0.15;
      ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
    }
    // the mega line: twice size S
    const megaY = Math.round(deckY - LAD.mega * u) + 0.5, megaOn = megaY > topM * 0.55;
    if (megaOn) { ctx.strokeStyle = MEGA; ctx.globalAlpha = 0.7; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(w * 0.02, megaY); ctx.lineTo(w * 0.98, megaY); ctx.stroke(); }
    ctx.restore();
    // the tank and the three sizes
    if (typeof window.WB_drawTank === 'function') {
      try { window.WB_drawTank(ctx, tankX, deckY, r, { face: 1, skin: 'olive', accent: '#54c8ff', aim: 32, tilt: 0, hp: 1 }); } catch (e) { /* tank.js missing */ }
    }
    cols.forEach((c, i) => {
      ctx.save();
      try { B.draw(ctx, Object.assign({ t: t + i * 0.7, x: c.cx, groundY: deckY, u, face: -1, size: c.s[0], phase: 1, act: 'idle', hp: 1, reduced: red }, B.portrait || {})); } catch (e) { /* skip */ }
      ctx.restore();
    });
    if (labels) {
      ctx.save(); ctx.textBaseline = 'bottom'; ctx.textAlign = 'right';
      ctx.font = '700 ' + fsN + 'px ' + FONT;
      const tagTxt = (txt, x0, y0, c) => {
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(6,8,16,0.72)'; ctx.fillRect(x0 - tw - 6, y0 - fsN - 3, tw + 8, fsN + 4);
        ctx.fillStyle = c; ctx.fillText(txt, x0, y0);
      };
      for (const c of cols) tagTxt((LAD.S * c.m).toFixed(1) + 'x', c.cx + box.l * c.m * u + u * 0.15, Math.round(deckY - LAD.S * c.m * u) - 2, lc);
      if (megaOn) tagTxt('MEGA FORM 15+  ' + LAD.mega.toFixed(1) + 'x', w * 0.98, megaY - 2, MEGA);
      ctx.restore();
      // names under the deck
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const fsB = compact ? 13 : clamp(Math.round(h * 0.058), 14, 26), fsS = compact ? 12 : clamp(Math.round(h * 0.032), 12, 15);
      const y0 = deckY + (compact ? 4 : Math.max(6, h * 0.02));
      const put = (x0, big, small, c) => {
        if (compact) {
          ctx.font = '700 ' + fsB + 'px ' + FONT; ctx.fillStyle = c; ctx.fillText(big + (small ? '  ' + small : ''), x0, y0);
          return;
        }
        ctx.font = '700 ' + fsB + 'px ' + FONT; ctx.fillStyle = c; ctx.fillText(big, x0, y0);
        ctx.font = '600 ' + fsS + 'px ' + FONT; ctx.fillStyle = '#c9d2ee'; ctx.fillText(small, x0, y0 + fsB * 1.05);
      };
      put(tankX, 'TANK', compact ? '' : '1 tank height', '#9fd8ff');
      cols.forEach((c) => put(c.cx, c.s[0], compact ? c.s[2].replace(' players', '') : c.s[2] + '  ' + (LAD.S * c.m).toFixed(1) + 'x', lc));
      ctx.restore();
      tag(ctx, w, h, { a: 'SIZE', b: 'GROWS WITH THE CROWD', sub: megaOn ? 'Health scales separately. 15+ players: the mega form, about 2x size S.' : 'Health scales separately. 15+ players: the mega form, about 2x S (' + LAD.mega.toFixed(1) + ' tank heights).', level: B.level });
    }
    ctx.restore();
  }

  window.WB_KIT = Object.freeze({ FONT, LEVEL, MEGA, color: col, tag, tagBottom, callout, hazard, ground, measure, sizes, rrect });
})();
