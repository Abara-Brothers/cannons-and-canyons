// Cannons & Canyons -- WORLD BOSS CAMERA AND EDGE MARKERS (preview hand-off module, Plan P task P10).
// This file holds the World Boss fight camera of spec 6.3 and 6.6 and the edge markers of spec 2.4
// item 13 and 6.3: where the camera looks to show your tank with the boss's reach, how it eases there,
// how it travels to the boss for the merge, the replay, the finale and the escape, how it frames the
// boss then, how it follows your own shells, and where the edge markers go and how they look.
// Everything except drawMarkers is pure and DOM-free (numbers in, numbers out, reading only WB_GEOM and
// WB_CAM_DATA), because the node checks load it on its own in a node:vm sandbox and Plan C ports its
// rules into the game: C5's framing and C6's marker layout must agree with it (C8's check "the game's
// camera is the approved camera"). drawMarkers draws only with the 2D context it is given.
//
// Units. x01 and y01 are fractions of the approved frame (x01 = (x - 18,900) / 12,000, y01 0 at the
// frame's top and 1 at its foot). A camera {x, y, z} is the view's centre in frame fractions and its zoom,
// as in WB_GEOM.clampCam; vw01 and vh01 are the view's size at zoom 1 in fitted-frame widths and heights
// (WB_GEOM.fitFrame). View px are the view's own pixels, (0, 0) at its top-left, with the fitted frame
// centred in the view, as the pages draw it.
//
// The zoom floors are measured data (task P2, ruling P2-2): the fight camera never zooms out below
// WB_CAM_DATA.zFightMin (0.6) and the boss framings never below WB_CAM_DATA.zMin (0.3909). A call that
// passes no zMin reads its floor from WB_CAM_DATA (wb-cam-data.js, loaded before this file), so the
// numbers live in one place and are never copied here.
//
// Drawing under this camera (ruling P3-M3). A page draws the arena with o.cam and o.view centred on the
// frame, and draws tanks, shells and the boss under WB_ARENA_CAM.apply(ctx, cam, w, h, 1) with the camera
// PRE-CLAMPED by WB_ARENA_CAM.clamp(cam, vw01, vh01). apply re-clamps for a view of the frame's own size
// only, so a raw camera would put the tanks somewhere else than the terrain; a pre-clamped one passes it
// unchanged. markers() takes that same clamped camera.
//
// globalThis.WB_CAMERA (frozen) = {
//   frame({tankX, reach: {x0, x1}, vw01, vh01, z, zMin}) -> {x, y, z, fits}   the fight framing (6.3)
//   ease(state, target, dt, tau) -> state      a critically damped step, 99% of the way at t = tau
//   trip({from, to, vw01, reduced, back}) -> {kind: 'pan' | 'fade' | 'cut', dur}   to the boss and back
//   bossFraming({anchor, bounds, fw, fh, U, vw, vh, zBase, zMin, bottom}) -> {x, y, z, fits}
//   followStep(prev, input) -> {target, next}  the follow of your own shells (6.6), for the preview only
//   markers({vw, vh, fw, fh, U, cam, phase, reduced, hud, you, boss, minions, squad}) -> Marker[]
//   markerBox(marker) -> {l, t, r, b}          the size square behind a marker's tip, view px
//   drawMarkers(ctx, list, t, reduced)         the markers' look: hand-drawn chevrons, no glyphs
//   floors() -> {zMin, zFightMin}              WB_CAM_DATA's two zoom floors
//   K, COLORS                                  the numbers and colours below }
(function () {
  'use strict';
  const G = globalThis.WB_GEOM;
  const K = Object.freeze({
    MARGIN: 0.06,          // framing and follow margin, a fraction of the view's width (height for y)
    EASE: 0.6,             // the framing ease, seconds (critically damped)
    OMEGA_TAU: 6.64,       // omega = 6.64 / tau puts a critically damped step 99% of the way at t = tau
    PAN: 0.8, BACK: 0.9,   // a trip within one view width pans (0.8 s there, 0.9 s back)
    FADE: 0.3,             // a trip from farther crossfades
    OUT: 0.45, FOLLOW: 0.25, HOLD: 0.5,   // the follow's zoom-out, tracking and hold on the impact
    RECUT: 0.1,            // reduced motion: a new still view when the shell comes within 10% of the edge
    PINCH_MAX: 2.2,        // two fingers zoom in up to 2.2 x z_base
    INSET: 10,             // a marker's tip sits 10 px inside the view's border
    GAP: 4,                // markers keep 4 px from each other and from the HUD
    ALPHA: 0.85,           // markers are 85% opaque
    SIZE: 0.85, MINION_SIZE: 0.65,   // chevron height in tank units U
    MINIONS_PER_EDGE: 3,   // the nearest three minions on each edge
    LABEL_PX: 12,          // squad callsigns, 12 px (house rule: no word below 12 px)
    LABEL_EM: 0.66,        // the callsign's width per character, an upper estimate for bold capitals
  });
  // YOU in the approved YOU chip's cyan (--b-cy), red (warning-marker red) while a warning marker covers
  // your tank, squad mates in a light neutral, the gold of an exposed weak spot, and the dark rim that
  // makes a marker read on every arena. None of them reaches pure white (comfort rule, spec 6.2).
  const COLORS = Object.freeze({ you: '#54c8ff', warn: '#ff3b30', squad: '#dfe5f2', gold: '#ffd23f', rim: 'rgba(0,0,0,0.6)' });
  const LABEL_FONT = '700 ' + K.LABEL_PX + 'px Rajdhani, Barlow, system-ui, sans-serif';
  const BOSS_X01 = G.toX01(G.BOSS_X), HULL01 = G.HULL_HALF / G.FW;

  function floors() {
    const d = globalThis.WB_CAM_DATA;
    if (!d || !isFinite(d.zMin) || !isFinite(d.zFightMin)) throw new Error('WB_CAMERA: load wb-cam-data.js before wb-camera.js, or pass zMin');
    return { zMin: d.zMin, zFightMin: d.zFightMin };
  }
  const floorOf = (given, key) => (given != null && isFinite(given) ? +given : floors()[key]);

  // ---- the fight framing (spec 6.3) --------------------------------------------------------------
  // The smallest stretch holding your tank (its hull plus the margin each side) and the boss's reach for
  // the phase (plus the same margin), centred. When that stretch is wider than the view, the view keeps
  // your tank's margin at its outer edge and looks toward the boss, whose edge marker shows the rest. The
  // arena's full height is always in view (y 0.5), and the result is clamped to the world.
  function frame(o) {
    const zMin = floorOf(o.zMin, 'zFightMin'), z = Math.max(zMin, o.z > 0 ? o.z : 1);
    const vw = o.vw01 / z, m = K.MARGIN * vw, t = G.toX01(o.tankX);
    const a0 = t - HULL01 - m, a1 = t + HULL01 + m, lo = Math.min(a0, o.reach.x0 - m), hi = Math.max(a1, o.reach.x1 + m);
    const fits = hi - lo <= vw + 1e-12;
    const x = fits ? (lo + hi) / 2 : t < BOSS_X01 ? a0 + vw / 2 : a1 - vw / 2;
    const c = G.clampCam({ x, y: 0.5, z }, o.vw01, o.vh01, zMin);
    return { x: c.x, y: c.y, z: c.z, fits };
  }

  // ---- the ease -----------------------------------------------------------------------------------
  // Each of x, y and z is a critically damped spring, omega = 6.64 / tau, stepped in closed form, so the
  // camera is in the same place after the same time whatever the frame rate (a phone at 30 fps on low
  // battery and one at 120 fps see the same move), never overshoots from rest, and is 99% of the way
  // to its target at t = tau. tau 0 jumps.
  function ease(s, target, dt, tau) {
    if (!(tau > 0)) return { x: target.x, y: target.y, z: target.z, vx: 0, vy: 0, vz: 0 };
    const w = K.OMEGA_TAU / tau, e = Math.exp(-w * dt), out = {};
    for (const k of ['x', 'y', 'z']) {
      const v = s['v' + k] || 0, c1 = s[k] - target[k], c2 = v + w * c1;
      out[k] = target[k] + (c1 + c2 * dt) * e;
      out['v' + k] = (c2 - w * (c1 + c2 * dt)) * e;
    }
    return { x: out.x, y: out.y, z: out.z, vx: out.vx, vy: out.vy, vz: out.vz };
  }

  // ---- the trip to the boss and back (spec 6.3) ---------------------------------------------------
  // Within one view width the camera pans (0.8 s there, 0.9 s back); from farther it crossfades in
  // 0.3 s, because a whip pan across the whole arena would be neither comfortable nor painted in time
  // (6.13). Reduced motion cuts.
  function trip(o) {
    if (o.reduced) return { kind: 'cut', dur: 0 };
    const z = o.from.z > 0 ? o.from.z : 1;
    if (Math.abs(o.to.x - o.from.x) <= o.vw01 / z) return { kind: 'pan', dur: o.back ? K.BACK : K.PAN };
    return { kind: 'fade', dur: K.FADE };
  }

  // ---- the boss framings: merge, final-blow replay, finale, escape (spec 6.3) ---------------------
  // The fit spans from the top of the boss (bounds in tank units U above its anchor) to the lowest
  // ground that matters (bottom, 0.80 of the frame), grown by 4% of its height each side. While that
  // lies inside the frame the approved framing stands (zBase, y 0.5); otherwise the camera centres on it
  // and eases out only as far as it needs. The width is checked the same way against the view's width.
  // Never below zMin: a boss too big for it is reported (fits false) rather than cropped silently.
  function bossFraming(o) {
    const zMin = floorOf(o.zMin, 'zMin'), bottom = o.bottom == null ? 0.80 : o.bottom;
    const A = o.anchor, B = o.bounds, uy = o.U / o.fh, ux = o.U / o.fw;
    const top01 = A.y01 - B.top * uy, pad = 0.04 * (bottom - top01), y0 = top01 - pad, y1 = bottom + pad;
    let z = o.zBase, y = 0.5;
    if (!(y0 >= 0 && y1 <= 1)) { z = Math.min(o.zBase, (o.vh / o.fh) / (y1 - y0)); y = (y0 + y1) / 2; }
    z = Math.min(z, (o.vw / o.fw) / ((B.l + B.r) * ux * 1.08));
    const fits = z >= zMin;
    return { x: A.x01 + (B.r - B.l) / 2 * ux, y, z: fits ? z : zMin, fits };
  }

  // ---- the follow of your own shells (spec 6.6), for the preview only ------------------------------
  // The shipped helper is Plan K's public/camera-follow.js; this one shows the owner the same behaviour.
  // Modes: idle (nothing to do, target null), out (the shell left the view: zoom out to the base view,
  // 0.45 s), follow (the shell is outside the base view too: track it at the base zoom, 0.25 s, with no
  // top limit; the horizontal clamp is never lifted), hold (the shot ended: hold 0.5 s), back (ease back
  // to the base view, 0.9 s). A pinch or pan cancels at once. Under reduced motion every move is a cut,
  // and a follow keeps its still view until the shell comes within 10% of that view's edge.
  const IDLE = Object.freeze({ target: null, next: Object.freeze({ mode: 'idle', t: 0, cut: null }) });
  function inside(b, c, vw01, vh01, frac) {
    const w = vw01 / c.z, h = vh01 / c.z;
    return b.x0 >= c.x - w * (0.5 - frac) && b.x1 <= c.x + w * (0.5 - frac) && b.y0 >= c.y - h * (0.5 - frac) && b.y1 <= c.y + h * (0.5 - frac);
  }
  function followStep(prev, I) {
    const p = prev || IDLE.next, mode = p.mode, dt = I.dt > 0 ? I.dt : 0, rd = !!I.reduced;
    const zMin = floorOf(I.zMin, 'zFightMin'), tau = (s) => (rd ? 0 : s);
    const clamp = (x, y, z) => G.clampCam({ x, y, z }, I.vw01, I.vh01, zMin);
    const base = clamp(I.base.x, I.base.y, I.base.z), cam = I.cam;
    const to = (c, tu, next) => ({ target: { x: c.x, y: c.y, z: c.z, tau: tu }, next });
    if (I.user) return IDLE;
    const b = I.box;
    if (b) {
      if (!inside(b, base, I.vw01, I.vh01, K.MARGIN)) {
        const t = mode === 'follow' ? p.t + dt : 0, bx = (b.x0 + b.x1) / 2, by = (b.y0 + b.y1) / 2;
        if (!rd) return to(clamp(bx, by, base.z), K.FOLLOW, { mode: 'follow', t, cut: null });
        const keep = mode === 'follow' && p.cut && inside(b, { x: p.cut.x, y: p.cut.y, z: base.z }, I.vw01, I.vh01, K.RECUT);
        const c = keep ? clamp(p.cut.x, p.cut.y, base.z) : clamp(bx, by, base.z);
        return to(c, 0, { mode: 'follow', t, cut: { x: c.x, y: c.y } });
      }
      if (mode === 'out' || mode === 'follow' || !inside(b, cam, I.vw01, I.vh01, K.MARGIN))
        return to(clamp(base.x, base.y, Math.min(cam.z, base.z)), tau(K.OUT), { mode: 'out', t: mode === 'out' ? p.t + dt : 0, cut: null });
      if (mode !== 'hold' && mode !== 'back') return IDLE;   // a shot that stays in view needs nothing
    } else if (mode === 'out' || mode === 'follow') {
      // The shot ended (input.end, or no live projectile left): hold where the camera is. A follow has
      // kept the shell in view to its end (it lags a Cannon shell by about 0.03 frame widths), so the
      // end point needs no move of its own, and a move here would jump the camera.
      const c = { x: cam.x, y: cam.y, z: cam.z };
      return to(c, 0, { mode: 'hold', t: 0, cut: c });
    }
    if (mode === 'hold') {
      const t = p.t + dt;
      const c = p.cut ? { x: p.cut.x, y: p.cut.y, z: p.cut.z > 0 ? p.cut.z : cam.z } : { x: cam.x, y: cam.y, z: cam.z };
      if (t < K.HOLD - 1e-9) return to(c, 0, { mode: 'hold', t, cut: c });
      return to(base, tau(K.BACK), { mode: 'back', t: 0, cut: null });
    }
    if (mode === 'back') {
      const t = p.t + dt;
      if (t < K.BACK - 1e-9) return to(base, tau(K.BACK), { mode: 'back', t, cut: null });
    }
    return IDLE;
  }

  // ---- the edge markers' layout (spec 2.4 item 13, 6.3) --------------------------------------------
  // Each marker is placed where the line from the view's centre to the object meets the view's border,
  // 10 px inside it, then slid along that inset border, 1 px at a time and nearest first, until it is
  // 4 px clear of the live HUD's rectangles and of every marker placed before it, in the priority YOU,
  // the boss, squad mates (in order), minions (nearest first). A marker with no room anywhere is left
  // out rather than drawn over another. Markers are never tappable (one finger aims from anywhere), so
  // nothing here is a hit target. The boss's marker takes the colour the caller gives (its level colour,
  // MEGA lilac #c9a6ff after the merge) and shows while its weak spot is out of view; strangers have no
  // input at all (answer 61). cam is the clamped camera the frame was drawn with.
  const SUPPRESSED = Object.freeze({ merge: true, replay: true, finale: true, escape: true });
  // the size square behind the tip: its centre lies size/2 back along the pointing direction
  function boxAt(x, y, ang, s) {
    const cx = x - s / 2 * Math.cos(ang), cy = y - s / 2 * Math.sin(ang);
    return { l: cx - s / 2, t: cy - s / 2, r: cx + s / 2, b: cy + s / 2 };
  }
  const markerBox = (m) => boxAt(m.x, m.y, m.ang, m.size);
  // A squad mate's callsign sits on the inward side of its chevron (level with it on a side edge, below
  // or above it on the top or bottom edge), so it never runs along the border into the next marker.
  function labelRect(box, ang, text) {
    const lw = Math.ceil(String(text).length * K.LABEL_EM * K.LABEL_PX) + 2, lh = K.LABEL_PX + 4;
    const c = Math.cos(ang), s = Math.sin(ang), mx = (box.l + box.r) / 2, my = (box.t + box.b) / 2;
    if (Math.abs(c) >= Math.abs(s)) {
      const l = c > 0 ? box.l - K.GAP - lw : box.r + K.GAP;
      return { l, t: my - lh / 2, r: l + lw, b: my + lh / 2, align: c > 0 ? 'right' : 'left' };
    }
    const t = s > 0 ? box.t - K.GAP - lh : box.b + K.GAP;
    return { l: mx - lw / 2, t, r: mx + lw / 2, b: t + lh, align: 'center' };
  }
  const apart = (a, b) => a.r + K.GAP <= b.l || b.r + K.GAP <= a.l || a.b + K.GAP <= b.t || b.b + K.GAP <= a.t;

  function markers(o) {
    if (SUPPRESSED[o.phase] === true) return [];
    const vw = o.vw, vh = o.vh, cam = o.cam, z = cam.z > 0 ? cam.z : 1, ccx = vw / 2, ccy = vh / 2;
    const L = K.INSET, Rt = vw - K.INSET, T = K.INSET, Bm = vh - K.INSET, w = Rt - L, h = Bm - T, P = 2 * (w + h);
    const at = (q) => ({ X: ccx + (q.x01 - cam.x) * o.fw * z, Y: ccy + (q.y01 - cam.y) * o.fh * z });
    const away = (q) => q.X < 0 || q.X > vw || q.Y < 0 || q.Y > vh;
    // where the line from the centre meets the inset border: the point, its edge and its distance p
    // along the border (clockwise from the top-left corner)
    function hit(q) {
      const dx = q.X - ccx, dy = q.Y - ccy;
      const tx = dx > 0 ? (Rt - ccx) / dx : dx < 0 ? (L - ccx) / dx : Infinity, ty = dy > 0 ? (Bm - ccy) / dy : dy < 0 ? (T - ccy) / dy : Infinity;
      if (tx <= ty) { const y = ccy + tx * dy; return dx > 0 ? { x: Rt, y, edge: 'right', p: w + (y - T) } : { x: L, y, edge: 'left', p: 2 * w + h + (Bm - y) }; }
      const x = ccx + ty * dx;
      return dy > 0 ? { x, y: Bm, edge: 'bottom', p: w + h + (Rt - x) } : { x, y: T, edge: 'top', p: x - L };
    }
    function pointAt(p) {
      p = ((p % P) + P) % P;
      if (p <= w) return { x: L + p, y: T };
      if (p <= w + h) return { x: Rt, y: T + (p - w) };
      if (p <= 2 * w + h) return { x: Rt - (p - w - h), y: Bm };
      return { x: L, y: Bm - (p - 2 * w - h) };
    }
    const items = [], big = K.SIZE * o.U, small = K.MINION_SIZE * o.U;
    const add = (kind, q, size, color, extra) => items.push({ kind, q, size, color, dot: false, label: null, pulse: false, tint: false, ...extra });
    if (o.you) { const q = at(o.you), cov = !!o.you.covered; if (away(q)) add('you', q, big, cov ? COLORS.warn : COLORS.you, { pulse: cov && !o.reduced, tint: cov && !!o.reduced }); }
    if (o.boss) { const q = at(o.boss); if (away(q)) add('boss', q, big, o.boss.color, { dot: !!o.boss.open }); }
    for (const s of o.squad || []) { const q = at(s); if (away(q)) add('squad', q, big, COLORS.squad, { label: String(s.name) }); }
    // minions out of view within one view width of the edge, the nearest three on each edge
    const near = [];
    (o.minions || []).forEach((m, i) => {
      const q = at(m); if (!away(q)) return;
      const d = Math.hypot(Math.max(0, -q.X, q.X - vw), Math.max(0, -q.Y, q.Y - vh));
      if (d <= vw) near.push({ m, q, d, i });
    });
    near.sort((a, b) => a.d - b.d || a.i - b.i);
    const perEdge = {};
    for (const n of near) {
      const e = hit(n.q).edge;
      perEdge[e] = (perEdge[e] || 0) + 1;
      if (perEdge[e] <= K.MINIONS_PER_EDGE) add('minion', n.q, small, n.m.color);
    }
    const hud = o.hud || [], placed = [], out = [];
    const inView = (r) => r.l >= 0 && r.t >= 0 && r.r <= vw && r.b <= vh;
    const clear = (r) => inView(r) && hud.every((u) => apart(r, u)) && placed.every((u) => apart(r, u));
    for (const it of items) {
      const h0 = hit(it.q);
      let spot = null;
      for (let k = 0; k <= Math.ceil(P / 2) && !spot; k++) {
        for (const d of k === 0 ? [0] : [k, -k]) {
          const tip = d === 0 ? h0 : pointAt(h0.p + d), ang = Math.atan2(it.q.Y - tip.y, it.q.X - tip.x);
          const box = boxAt(tip.x, tip.y, ang, it.size), rects = it.label ? [box, labelRect(box, ang, it.label)] : [box];
          if (rects.every(clear)) { spot = { tip, ang, rects }; break; }
        }
      }
      if (!spot) continue;
      for (const r of spot.rects) placed.push(r);
      out.push({ kind: it.kind, x: spot.tip.x, y: spot.tip.y, ang: spot.ang, size: it.size, color: it.color, alpha: K.ALPHA, dot: it.dot, label: it.label, pulse: it.pulse, tint: it.tint });
    }
    return out;
  }

  // ---- the edge markers' look ---------------------------------------------------------------------
  // A notched chevron drawn as a path (no glyph, no emoji), its tip at the marker's point, filled in the
  // marker's colour with a 2 px dark rim; a small gold dot for an exposed weak spot; a squad mate's
  // callsign beside it at 12 px. The YOU marker pulses between 0.6 and 1.0 of its alpha at 1 Hz (a gentle
  // pulse, never a strobe) and is steady under reduced motion.
  function drawMarkers(ctx, list, t, reduced) {
    for (const m of list) {
      const s = m.size, a = m.alpha * (m.pulse && !reduced ? 0.8 + 0.2 * Math.cos(2 * Math.PI * t) : 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(m.x, m.y); ctx.rotate(m.ang);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-s, -s / 2); ctx.lineTo(-0.6 * s, 0); ctx.lineTo(-s, s / 2); ctx.closePath();
      ctx.fillStyle = m.color; ctx.fill();
      ctx.lineJoin = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = COLORS.rim; ctx.stroke();
      if (m.dot) {
        ctx.beginPath(); ctx.arc(-0.33 * s, 0, 0.12 * s, 0, 2 * Math.PI);
        ctx.fillStyle = COLORS.gold; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = COLORS.rim; ctx.stroke();
      }
      ctx.restore();
      if (m.label) {
        const r = labelRect(markerBox(m), m.ang, m.label);
        ctx.save();
        ctx.globalAlpha = a; ctx.font = LABEL_FONT; ctx.textAlign = r.align; ctx.textBaseline = 'middle';
        const x = r.align === 'right' ? r.r - 1 : r.align === 'left' ? r.l + 1 : (r.l + r.r) / 2, y = (r.t + r.b) / 2;
        ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = COLORS.rim; ctx.strokeText(m.label, x, y);
        ctx.fillStyle = m.color; ctx.fillText(m.label, x, y);
        ctx.restore();
      }
    }
  }

  globalThis.WB_CAMERA = Object.freeze({ frame, ease, trip, bossFraming, followStep, markers, markerBox, drawMarkers, floors, K, COLORS });
})();
