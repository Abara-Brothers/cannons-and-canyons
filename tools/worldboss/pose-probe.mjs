// The World Boss pose probe (Plan C task C9; controller rulings C9-F1..F6,
// pre-flight ruling RL-6): records the approved boss modules' own poses, the
// oracle test/wb_script.mjs holds public/wb/boss-script.js to.
//
//   node tools/worldboss/pose-probe.mjs [boss...]      (default: every boss moved so far)
//
// For each boss it loads the approved module from Plan P's P2 checkpoint
// (.superpowers/sdd3/wb-preview/.qa/p0/ckpt/P2/shared/, never the live
// shared/ files that Track A edits: RL-6), after checking its sha1 against
// that checkpoint's checkpoints.txt, into headless Chrome, and plays the
// phase views p1, p2, p3 and the mega view of its own scene() at 30 frames a
// second for one loop each (10 to 18 s), 1 ms after
// each frame's start (so that no sample sits on a beat's edge, where
// floating point could put the art and the script on opposite sides of
// it), at 874 x 402, labels off, normal motion,
// standing on the game's own arena ground (public/wb/arena-ground.js, the
// approved ground moved into the game). The module's WB_POSE_PROBE hook
// (Plan P, P2) hands over the pose s each frame draws the boss with.
//
// The derived pose is sampled INSIDE the page (ruling C9-F6): s holds
// functions (groundAt) and the parts are placed by the module's own rig,
// which no JSON of s carries. Every pose is first normalised to the WORLD
// scale (ruling C9-F1): the ground point (x01 = x / w, groundY01 = groundY /
// h) is kept exactly, and every height in pixels (alt) is turned into tank
// heights of that view (alt / u), so that the view's own ease-out (Cratermaw
// p2 and p3 EASE_OUT 0.81, the mega view's megaFit) is left to the fight
// camera. The normalised pose is then drawn once more, at the world frame
// (12,000 x 5,520 units, the tank height U = min(0.08 h, 0.0368 w)), through
// the module's own draw(ctx, s) / drawMega(ctx, s), whose return value holds
// the very view and arm frames the rig drew with (the bob included). From
// those the page reads, in frame fractions:
//   - the body: the projected body centre (0, -50, 0), the projected bone
//     to the body's top (0, -100, 0) as rot, and the frame's perspective
//     factor p as scale (the part-frame contract of ruling C9-F4, written
//     out in public/wb/boss-script.js);
//   - each arm (Cratermaw armR = the rig's sgn +1, armL = sgn -1): the
//     projected shoulder, the projected bone shoulder -> wrist as rot, the
//     arm frame's p as scale;
//   - the weak spot: the module's own coreAt / coreAtMega;
//   - facing (the view's near side), hidden (burrow >= 1), r01 = heightPx /
//     2 / h (ruling C9-F5).
// The page's derivation reads each boss's own rig (its parts, as its draw
// returns them, or as the rig its draw builds places them).
// Cratermaw: a size changes only the body height H, and the rig scales
// every offset from (x, groundY - alt) by H, so the page also draws every
// pose at S and L and checks that their derived poses are M's rescaled by
// the height ratio; the fixture keeps M and the check's largest error, and
// the test derives S and L from M the same way.
//
// The Crystal Scorpion (C9b) is posed in its views' world space: one camera
// for the whole view (s.cam) and a root path in boss units (s.rootAt(t) ->
// {o, F, U}) that walks the floor, climbs the cave's wall and roof and
// falls. The cave is the Geode arena's (WB_ARENAS.geode.cave): the probe
// loads arenas.js from Plan P's P10 checkpoint (sha1-checked like the boss
// module; its cave outline is the one in every checkpoint of it), as the
// approved pages did. Its normalisation (C9-F1): every point the pose names
// (the root, the stinger's aim, the fall's shadow) is moved to the world
// frame at the same frame fractions and depth, so a ground point stays
// exact and the mega view's eased-out camera is left to the fight camera;
// directions and boss-unit lengths are kept. Its perspective camera scales
// a size about no single point, so the page draws every pose at S, M and L
// and the fixture keeps all three.
//
// The Neon Hydra (C9c): its scenes build the body pose P themselves and the
// module's pass-through (poseS) hands over P, in the view's pixels; the page
// moves it to the world frame (window.__probeHydra, below) and places the
// parts with the module's own rigOf. Its size rule is the module's own
// drawPose (the whole pose scaled about its ground point), so the fixture
// keeps M, the page checks every pose at S and L against the rig, and the
// test derives S and L from M the same way.
//
// Stormwing (C9d): its views hand draw / drawMega a draw state s in the frame's pixels and hover units;
// the page moves it to the world frame (window.__probeStormwing, below), solves its Broadside barrels
// again there (the module's own aim, proven first at the view), and places the body, the wings and the
// chest turbine with the module's own rig. Its perspective camera scales a size about no single point,
// so the page draws every pose at S, M and L, as the Scorpion's. Its timelines are read from the
// views' own setup in the page.
//
// The Eclipse Warden (C9e): its views hand draw / drawMega the s their figure is drawn from (pose
// weights, no act), in the pixels of the temple camera, which cranes up (the arena drawn taller, its
// ground in the frame's pixels, craneFrame); the page reads the ground point in fractions of that
// craned arena (the crane is the fight camera's, C9-F1), the altitude in tank heights, and places the
// body, the four arms and the eclipse core with the module's own makeQ / titanQ and wardenRig, as draw
// and drawMega do. The bobs and the breathing run on the fight's clock (the art row's t, never wrapped).
// Its per-figure perspective scales the flying altitude about no single point, so every pose is drawn
// at S, M and L. Its records' moments are the views' own constants, checked against the views' own
// markers and poses in the page.
//
// Each view's timeline, the records that reproduce it (phase starts and
// attack moments), is written beside its samples. The attack moments are the
// view's own constants, each cited to its line in the module; the probe
// checks the recorded poses agree with them (the act at every beat's edges).
// It also copies P2's wb-cam-data.json to test/fixtures/wb-pose-probe/
// cam-data.json after checking its sha1 (RL-6: the test reads only committed
// files).
//
// Chrome resolves no host but this machine (house rule 25), on ports the OS
// hands out (never Track A's 3994/4994, ruling C9-F6), and everything it
// starts is stopped by PID when the probe ends. A local tool: CI never runs
// it, and it never writes anything but the fixtures.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));   // decoded: the path has spaces
const P0 = join(ROOT, '.superpowers/sdd3/wb-preview/.qa/p0');
const CKPT = join(P0, 'ckpt/P2/shared');
const OUT = join(ROOT, 'test/fixtures/wb-pose-probe');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_MS = 60000;
const FW = 874, FH = 402, FPS = 30;

// ---- What each boss's views are, and the records that reproduce them --------------------
// T is the scene time the loop is sampled from (a whole number of loops, so
// the scene's own tau runs 0..12): the test starts that view's loop at
// startAt + T s, after a warm-up the records set up (test/wb_script.mjs), so
// the animation clock s.t the script gives (seconds since startAt) is the
// scene's t. Times in the timelines are art seconds from the loop's start;
// x values are frame fractions.
const BOSSES = {
  cratermaw: {
    file: 'boss-cratermaw.js', arena: 'lunar', sizes: 'rescale', extras: [],
    anchor: '  (window.WB_BOSSES = window.WB_BOSSES || {}).cratermaw = def;\n',
    inject: '  globalThis.__WB_PROBE_RIG = { frm, pose, PX, PY };\n',
    views: {
      // viewP1 (boss-cratermaw.js:2904-2918, 2954-2959): Regolith Spit at 1.6 and 5.4 (the attack
      // segments), the rock leaves the maw at atk 0.72 and lands 0.62 + 0.55 s later (the first of the
      // three); Drill Charge at 7.7 (the windup), its strip from the boss's front 0.18 w toward the
      // left, the tank it hits at 9.75 (ageOf(W, 9.75, ...)).
      p1: {
        T: 12, phase: 1, mega: false,
        timeline: [
          { weapon: 'regolith_spit', a: 1.6, i: 1.6 + 1.6 * 0.72 + 0.62 + 0.55, markers: [{ k: 'circle', x01: 0.06 }, { k: 'circle', x01: 0.145 }, { k: 'circle', x01: 0.25 }] },
          { weapon: 'regolith_spit', a: 5.4, i: 5.4 + 1.6 * 0.72 + 0.62 + 0.55, markers: [{ k: 'circle', x01: 0.75 }, { k: 'circle', x01: 0.855 }, { k: 'circle', x01: 0.94 }] },
          { weapon: 'drill_charge', a: 7.7, i: 9.75, markers: [{ k: 'strip', x01: [0.3107, 0.4907] }] },
        ],
        edges: [[1.6, 'attack'], [3.2, 'idle'], [5.4, 'attack'], [7.0, 'idle'], [7.7, 'special'], [9.85, 'idle'], [10.3, 'move']],
      },
      // viewP2 (boss-cratermaw.js:3031-3043, 3052): two Moon Slam leaps; each crouches (the second
      // half of the 0-0.75 idle, and 5.6-6.0), flies 2.75 s and lands at 3.5 (x 0.63) and 8.75 (x 0.37).
      p2: {
        T: 24, phase: 2, mega: false,
        timeline: [
          { weapon: 'moon_slam', a: 0.375, i: 3.5, markers: [{ k: 'circle', x01: 0.63 }] },
          { weapon: 'moon_slam', a: 5.6, i: 8.75, markers: [{ k: 'circle', x01: 0.37 }] },
        ],
        edges: [[0.75, 'fly'], [3.5, 'attack'], [4.2, 'special'], [5.0, 'idle'], [6.0, 'fly'], [8.75, 'attack'], [9.45, 'idle'], [10.05, 'move'], [11.6, 'idle']],
      },
      // viewP3 (boss-cratermaw.js:3188-3225): a 6 s cycle per Undermine: it dives at k 5.2-6.0 of the
      // cycle before, tunnels 1.5 s (the circle tracks the tank until k 0.9, then locks), erupts at
      // k 1.5 under the locked point and hops to its plateau spot. The third record is the dive at 11.2
      // that the next loop's first cycle erupts from. lockX is read from the pose at the eruption.
      p3: {
        T: 24, phase: 3, mega: false,
        timeline: [
          { weapon: 'undermine', a: -0.8, lock: 0.9, i: 1.5, lockFrom: 1.5 },
          { weapon: 'undermine', a: 5.2, lock: 6.9, i: 7.5, lockFrom: 7.5 },
          { weapon: 'undermine', a: 11.2, lock: 12.9, i: 13.5, lockFrom: 1.5 },
        ],
        edges: [[0, 'special'], [1.5, 'fly'], [2.0, 'idle'], [5.2, 'special'], [7.5, 'fly'], [8.0, 'idle'], [11.2, 'special']],
      },
      // viewMega (boss-cratermaw.js:3412, 3434-3436): the Orbital Drill twice, the dish charging from
      // c0 (1.8, 7.0), its line marker from m0 1.5 s before the hit (4.1, 9.3).
      mega: {
        T: 12, phase: null, mega: true,
        timeline: [
          { weapon: 'orbital_drill', a: 1.8, i: 4.1, markers: [{ k: 'beam', x01: 0.1 }] },
          { weapon: 'orbital_drill', a: 7.0, i: 9.3, markers: [{ k: 'beam', x01: 0.9 }] },
        ],
        edges: [],
      },
    },
  },
  scorpion: {
    file: 'boss-scorpion.js', arena: 'geode', sizes: 'drawn', extras: [{ ckpt: 'P10', file: 'arenas.js' }],
    anchor: '  (window.WB_BOSSES = window.WB_BOSSES || {}).scorpion = def;\n',
    inject: '  globalThis.__WB_PROBE_RIG_SCORPION = { makeCam, unproject, P2, fOf, fPt, vdot, vnorm, BK };\n',
    views: {
      // viewP1 (boss-scorpion.js:1625-1668): two Shard Volleys, the tail cocking from 1.6 and 6.4 (atk over
      // 1.8 s), the first shards landing 1.5 s after their red strip appears (2.05, 6.85): 3.55 and 8.35; the
      // strips 0.03-0.36 and 0.64-0.97. The claw snap at 5.4 is the view's own flourish, not a weapon.
      p1: {
        T: 12, loop: 12, phase: 1, mega: false,
        timeline: [
          { weapon: 'shard_volley', a: 1.6, i: 3.55, markers: [{ k: 'strip', x01: [0.03, 0.36] }] },
          { weapon: 'shard_volley', a: 6.4, i: 8.35, markers: [{ k: 'strip', x01: [0.64, 0.97] }] },
        ],
        edges: [[1.6, 'attack'], [3.4, 'idle'], [6.4, 'attack'], [8.2, 'idle']],
      },
      // viewP2 (boss-scorpion.js:1707-1806): the 18 s wall crawl; two Stinger Lasers, each from 0.1 s
      // before its red line (5.95, 10.55: the open claws and the act come first) to its beam 1.5 s later
      // (7.45, 12.05), sweeping 0.04 -> 0.34 and 0.96 -> 0.66. The claw spread at 8.7 (the Scorplings'
      // drop) is the view's own beat, not a weapon.
      p2: {
        T: 36, loop: 18, phase: 2, mega: false,
        timeline: [
          { weapon: 'stinger_laser', a: 5.85, i: 7.45, markers: [{ k: 'line', x01: [0.04, 0.34] }] },
          { weapon: 'stinger_laser', a: 10.45, i: 12.05, markers: [{ k: 'line', x01: [0.96, 0.66] }] },
        ],
        edges: [[5.85, 'idle'], [8.35, 'move'], [8.7, 'idle'], [9.9, 'move'], [10.45, 'idle'], [12.95, 'move']],
      },
      // viewP3 (boss-scorpion.js:1852-1940): the Ceiling Drop: the red circle under the home spot (x 0.5)
      // 1.5 s before it lands (10.0 -> 11.5; the drop at -2.0 -> -0.5 is the loop before's, which the
      // view's first 1.9 s recover from), and a Shard Volley from the roof at 6.3 (atk over 1.4 s; its
      // strip 0.62-0.97 from 6.5, the shards landing at 8.0).
      p3: {
        T: 24, loop: 12, phase: 3, mega: false,
        timeline: [
          { weapon: 'ceiling_drop', a: -2.0, i: -0.5, markers: [{ k: 'circle', x01: 0.5 }] },
          { weapon: 'shard_volley', a: 6.3, i: 8.0, markers: [{ k: 'strip', x01: [0.62, 0.97] }] },
          { weapon: 'ceiling_drop', a: 10.0, i: 11.5, markers: [{ k: 'circle', x01: 0.5 }] },
        ],
        edges: [[1.6, 'move'], [6.3, 'attack'], [7.7, 'move'], [8.6, 'idle'], [11.0, 'fly'], [11.5, 'idle']],
      },
      // viewMega (boss-scorpion.js:2021-2110): the Twin Stinger Beams, from 0.1 s before their two red
      // lines (1.0) to the beams 1.5 s later (2.5), sweeping 0.05 -> 0.36 and 0.36 -> 0.05; the Claw
      // Mortar, the claws rising from 5.4, the first shell landing at 7.35 (its circles 0.88 and 0.95).
      mega: {
        T: 12, loop: 12, phase: null, mega: true,
        timeline: [
          { weapon: 'twin_stinger_beams', a: 0.9, i: 2.5, markers: [{ k: 'line', x01: [0.05, 0.36] }, { k: 'line', x01: [0.36, 0.05] }] },
          { weapon: 'claw_mortar', a: 5.4, i: 7.35, markers: [{ k: 'circle', x01: 0.88 }, { k: 'circle', x01: 0.95 }] },
        ],
        edges: [],
      },
    },
  },
  // The Neon Hydra (C9c). Its scenes build their own body poses P (battleP and overlordPose, the heads
  // aimed by applyAim, the cable run) and the module's QA pass-through (poseS, P2) hands over P itself,
  // in the view's pixels. Every attack moves the heads only, but the views' own beats set P.act 'idle'
  // throughout, so there are no act edges: each timeline record instead names [moment, head], where the
  // head it fires opens its jaw or charges (jaw or charge 0.5 or more), checked against the poses.
  hydra: {
    file: 'boss-hydra.js', arena: 'skyline', sizes: 'pose', extras: [],
    anchor: '  (window.WB_BOSSES = window.WB_BOSSES || {}).hydra = BOSS;\n',
    inject: '  globalThis.__WB_PROBE_RIG_HYDRA = { rigOf, pj, xfP, applyAim, cache, groundSig, HYDRA, OVER, EYE, PITCH, HORIZ, HEIGHTS, SIZE_MUL };\n',
    views: {
      // viewP1 (boss-hydra.js:2712-2756, a 10 s loop): Neon Darts by the right head (2) at the strip 0.69-0.79, the first dart
      // landing at 3.4, and by the left head (0) at 0.11-0.21, landing at 7.1 (addSalvo); the whole upper body turns toward each
      // from 1.8 s before its landing to 1.0 s after (yawTrack [1.6, 4.4, 0.3], [5.3, 8.1, -0.3]). The middle head's hiss at
      // 8.1-9.2 is the view's own beat, not a weapon.
      p1: {
        T: 10, loop: 10, phase: 1, mega: false,
        timeline: [
          { weapon: 'neon_darts', a: 1.6, i: 3.4, markers: [{ k: 'strip', x01: [0.69, 0.79] }], check: [3.4, 2] },
          { weapon: 'neon_darts', a: 5.3, i: 7.1, markers: [{ k: 'strip', x01: [0.11, 0.21] }], check: [7.1, 0] },
        ],
      },
      // viewP2 (:2757-2874): the 12 s cable run; Neon Darts by the left head (0: the near one, as the run faces right) at
      // 0.815-0.905, its red strip from 5.25 (1.5 s before the first dart, drawSalvos), landing at 6.75. The spark snakes are
      // minions, not the boss's pose.
      p2: {
        T: 24, loop: 12, phase: 2, mega: false,
        timeline: [{ weapon: 'neon_darts', a: 5.25, i: 6.75, markers: [{ k: 'strip', x01: [0.815, 0.905] }], check: [6.75, 0] }],
      },
      // viewP3 (:2876-2983): Glitch Missiles, two from the left head (launched 0.95 and 1.3, each landing 1.9 s later; its jaw
      // opening from 0.45 s before the first launch) on the circles 0.05 and 0.215, and two from the right head (4.0, 4.35) on
      // 0.73 and 0.935; the EMP Pulse charging the middle head from its strip at 6.6 to the pulse at 8.1 (emp.t0, emp.t1).
      p3: {
        T: 24, loop: 12, phase: 3, mega: false,
        timeline: [
          { weapon: 'glitch_missiles', a: 0.5, i: 2.85, markers: [{ k: 'circle', x01: 0.05 }, { k: 'circle', x01: 0.215 }], check: [0.95, 0] },
          { weapon: 'glitch_missiles', a: 3.55, i: 5.9, markers: [{ k: 'circle', x01: 0.73 }, { k: 'circle', x01: 0.935 }], check: [4.0, 2] },
          { weapon: 'emp_pulse', a: 6.6, i: 8.1, markers: [{ k: 'strip', x01: [0.26, 0.74] }], check: [8.1, 1] },
        ],
      },
      // viewMega (:3054-3133): two Laser Grids, the eight side heads charging from their red lines (2.4, 8.0) to the beams 1.5 s
      // later (3.9, 9.5) and sweeping to 5.5 and 11.1; the crown's slow sway settles from 0.4 s before the lines (2.0, 7.6) to
      // 0.5 s after the sweep. The lines run from the heads' mouths to the roofs (beamX at the beams' start).
      mega: {
        T: 12, loop: 12, phase: null, mega: true,
        timeline: [
          { weapon: 'laser_grid', a: 2.0, i: 3.9, markers: [{ k: 'line', x01: [0.58, 0.58] }, { k: 'line', x01: [0.96, 0.96] }, { k: 'line', x01: [0.42, 0.42] }, { k: 'line', x01: [0.04, 0.04] }], check: [3.9, 0] },
          { weapon: 'laser_grid', a: 7.6, i: 9.5, markers: [{ k: 'line', x01: [0.58, 0.58] }, { k: 'line', x01: [0.96, 0.96] }, { k: 'line', x01: [0.42, 0.42] }, { k: 'line', x01: [0.04, 0.04] }], check: [9.5, 8] },
        ],
      },
    },
  },
  // Stormwing (C9d). Its views pose it with a draw state s in the frame's pixels and hover units; its
  // timelines are read from the views' own setup (their volleys, bomb run, chains and rails), in the
  // page, so no moment is retyped; the act edges below are the views' boss() functions' and the probe
  // checks the poses agree with them.
  stormwing: {
    file: 'boss-stormwing.js', arena: 'citadel', sizes: 'storm', extras: [],
    anchor: '    scene,\n  };\n',
    inject: '  globalThis.__WB_PROBE_RIG_STORMWING = { rig, bossCam, bossInfo, wingPlane, megaS, ap3, dr3, P1, P2, P3, PG, BOSS_S, SIZE };\n',
    views: {
      // viewP1 (P1 :3084-3167, a 10 s loop): two Broadsides, the battery charging from 1.5 s before each fires
      // (2.1 left, 7.1 right) to 0.6 s after, the first shell landing 0.95 s after the fire; turns 4.0-5.0, 9.0-10.0
      p1: { T: 10, loop: 10, phase: 1, mega: false, edges: [[0.6, 'attack'], [2.7, 'idle'], [4.0, 'move'], [5.0, 'idle'], [5.6, 'attack'], [7.7, 'idle'], [9.0, 'move']] },
      // viewP2 (P2 :3209-3290): the 12 s flight loop; one Carpet Bomb run, its strip from 1.5 s before the
      // first bomb lands (2.07 -> 3.57), the bay open over 2.5-4.1; it flies throughout
      p2: { T: 24, loop: 12, phase: 2, mega: false, edges: [] },
      // viewP3 (P3 :3387-3440): the landing (0-1.4), two Chain Lightnings, the head up from 1.5 s before each
      // strike (4.5, 9.0) to 0.7 s after; turns 6.0-6.8, 10.2-11.0; the lift for the next landing from 11.0
      p3: { T: 24, loop: 12, phase: 3, mega: false, edges: [[1.4, 'idle'], [3.0, 'special'], [5.2, 'idle'], [6.0, 'move'], [6.8, 'idle'], [7.5, 'special'], [9.7, 'idle'], [10.2, 'move']] },
      // viewMega (PG :3677-3729): two Railstorms, the pods locking on (1.35, 7.35) and firing 1.5 s later, the
      // first rail-shell landing 0.3 s after the fire; turns 5.4-6.9, 10.4-11.9
      mega: { T: 12, loop: 12, phase: null, mega: true, edges: [[1.35, 'attack'], [3.75, 'idle'], [5.4, 'move'], [6.9, 'idle'], [7.35, 'attack'], [9.75, 'idle'], [10.4, 'move']] },
    },
  },
  // The Eclipse Warden (C9e). Its views pose it with the s a bare draw / drawMega takes (sceneS :2512-2516,
  // titanS :3396-3399): pose weights (makeQ :616), never an act. Each record's moments are the view's own
  // constants, cited to their lines: a is where its beat's first weight starts (the record's t0: nothing
  // is anticipated, ruling C9-F2), i where the first of its shells lands. The page checks them against the
  // view's own laid-out markers (S.fx, the marker layer: markerCircle and markerStrip show each 1.5 s
  // before it lands), both ways (every record's i lands, every marker belongs to a record), and the probe
  // checks each beat's weight is at rest the frame before a and moves after it (beat: [field, rest]). The
  // Corona Flares' impacts are their first flare's landing, read from those markers (coronaAt :2721-2742
  // flies them from the halo); the script reads no Corona Flare marker, so its two strips stand for the
  // art's ten flares (the server's shape: a strip on each flank). The Shadow Meteors play no beat (the
  // arms stay raised in Totality's stance): their records are there to show they change no pose.
  warden: {
    file: 'boss-warden.js', arena: 'eclipse', sizes: 'warden', extras: [],
    anchor: '  if (window.__WARDEN_QA) window.__wardenDbg = { fusionState, flyT, FLY, makeQ, palette, wardenRig, relicSockets, titanQ, rampOf, FUS, getScene, wardenState, drawWardenFigure, titanState, drawTitanFigure };\n',
    inject: '  globalThis.__WB_PROBE_RIG_WARDEN = { makeQ, titanQ, wardenRig, titanRigH, getScene, mv, tP, CAM0, F3, BOSS_S, MEGA_X, SIZE_MUL, battleU };\n',
    views: {
      // buildP1 (:2586-2633, a 12 s loop): Sunfire Orbs at the right (charge from 1.95, released at 3.05
      // from the front hand, the first orb landing tf 1.5 s later; orbVolley :2527-2541, :2611) and at the
      // left (8.85, 9.95, :2612); a Temple Stomp from xR, its two strips from 4.1 (tS - 1.5) to the slam at
      // 5.6 (:2614-2618)
      p1: {
        T: 12, loop: 12, phase: 1, mega: false,
        timeline: [
          { weapon: 'sunfire_orbs', a: 1.95, i: 3.05 + 1.5, markers: [{ k: 'circle', x01: 0.775 }, { k: 'circle', x01: 0.815 }, { k: 'circle', x01: 0.935 }], beat: ['charge', 0] },
          { weapon: 'temple_stomp', a: 5.6 - 1.5, i: 5.6, markers: [{ k: 'strip', x01: [0.545 - 0.055, 0.30] }, { k: 'strip', x01: [0.545 + 0.055, 0.70] }], beat: ['stomp', 0] },
          { weapon: 'sunfire_orbs', a: 8.85, i: 9.95 + 1.5, markers: [{ k: 'circle', x01: 0.225 }, { k: 'circle', x01: 0.185 }, { k: 'circle', x01: 0.065 }], beat: ['charge', 0] },
        ],
      },
      // buildP2 (:2700-2779): two Corona Flares, the halo spreading from 1.3 and 8.3, the flares leaving it at
      // 2.6 and 9.6 (:2743); the Temple Sentinels' summon (raise, 3.7-5.4) is the loop's
      p2: {
        T: 24, loop: 12, phase: 2, mega: false,
        timeline: [
          { weapon: 'corona_flare', a: 1.3, iFrom: [2.6, 5.6], markers: [{ k: 'strip', x01: [0.05, 0.25] }, { k: 'strip', x01: [0.75, 0.95] }], beat: ['spread', 0] },
          { weapon: 'corona_flare', a: 8.3, iFrom: [9.6, 12.6], markers: [{ k: 'strip', x01: [0.05, 0.25] }, { k: 'strip', x01: [0.75, 0.95] }], beat: ['spread', 0] },
        ],
      },
      // buildP3 (:2781-2822, a 10 s loop): Shadow Meteors, one every 1.1 s from 0.7 at the tanks' lanes
      // (TANK_XS :2170, each offset by its share of w), a red circle 1.5 s before each (:2791-2796); quicker
      // Sunfire Orbs, the arms coming down from 4.0, released at 4.95 at the left (tanks 2 and 1, its side
      // then), each 1.2 s in the air (:2814-2817)
      p3: {
        T: 20, loop: 10, phase: 3, mega: false,
        timeline: [
          ...[[0, 0.03], [5, 0], [1, 0], [4, 0.0], [2, 0.045], [3, 0], [0, 0.05], [5, -0.03], [1, 0.04]].map(([ti, off], k) => (
            { weapon: 'shadow_meteors', a: 0.7 + k * 1.1 - 1.5, i: 0.7 + k * 1.1, markers: [{ k: 'circle', x01: [0.065, 0.145, 0.225, 0.775, 0.855, 0.935][ti] + off }], beat: null })),
          { weapon: 'sunfire_orbs', a: 4.0, i: 4.95 + 1.2, markers: [{ k: 'circle', x01: 0.225 }, { k: 'circle', x01: 0.145 }], beat: ['raise', 1] },
        ],
      },
      // buildMega (:3403-3473, a 10 s loop): the Black Sun, charged from 0.6 above the crown, the Titan
      // turning to the left flank (1.45-2.15) and hurling it at 2.25 (x 0.2 w), the burst at 6.0 (:3418-3420)
      mega: {
        T: 10, loop: 10, phase: null, mega: true,
        timeline: [{ weapon: 'black_sun', a: 0.6, i: 6.0, markers: [{ k: 'circle', x01: 0.2 }], beat: ['charge', 0] }],
      },
    },
  },
};

// ---- Checkpoint inputs (RL-6) ------------------------------------------------------------
const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');
const pinned = new Map();   // '<checkpoint>/<file>' -> sha1
for (const line of readFileSync(join(P0, 'checkpoints.txt'), 'utf8').split('\n')) {
  const m = line.match(/^(P\d+) ([0-9a-f]{40})  shared\/(\S+)$/);
  if (m) pinned.set(`${m[1]}/${m[3]}`, m[2]);
}
function checkpointFile(name, ckpt = 'P2') {
  const buf = readFileSync(join(P0, 'ckpt', ckpt, 'shared', name));
  const pin = pinned.get(`${ckpt}/${name}`);
  if (!pin) throw new Error(`pose-probe: checkpoints.txt pins no ${ckpt} sha1 for shared/${name}`);
  if (sha1(buf) !== pin) throw new Error(`pose-probe: ckpt/${ckpt}/shared/${name} is not the checkpointed file (sha1 ${sha1(buf)}, pinned ${pin})`);
  return buf;
}

const want = process.argv.slice(2);
const ids = want.length ? want : Object.keys(BOSSES);
for (const id of ids) if (!BOSSES[id]) throw new Error(`pose-probe: no probe for ${id} yet (moved so far: ${Object.keys(BOSSES).join(', ')})`);
if (!existsSync(CHROME)) { console.error(`pose-probe: no Chrome at ${CHROME}`); process.exit(3); }

// The scratch copy of each module differs from the checkpoint by one line: it
// lends the page the rig's own functions (Cratermaw: the frame function, the
// identity pose and the projections, so the body frame is placed by the
// module's own frm(); the Scorpion: its camera, projection and frame
// helpers). It is served from memory and never written anywhere.
const scratch = {}, extras = {};
for (const id of ids) {
  const { anchor, inject } = BOSSES[id];
  const src = checkpointFile(BOSSES[id].file).toString('utf8');
  if (src.split(anchor).length !== 2) throw new Error(`pose-probe: boss-${id}.js no longer ends with its registration line`);
  scratch[id] = src.replace(anchor, anchor + inject);
  for (const x of BOSSES[id].extras) extras[x.file] = { buf: checkpointFile(x.file, x.ckpt), ckpt: x.ckpt };
}
const camData = checkpointFile('wb-cam-data.json');

// ---- A page server on a free port: the scratch modules and the game's public/wb ---------
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>pose probe</title></head><body>
${Object.keys(extras).map((f) => `<script src="/extra/${f}"></script>`).join('\n')}
${ids.map((id) => `<script src="/boss/${id}.js"></script>`).join('\n')}
<script type="module">
import { groundY01 } from '/public/wb/arena-ground.js';
window.__groundY01 = groundY01;
window.__ready = true;
</script></body></html>`;
const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let body = null, type = 'text/plain';
  if (url === '/' || url === '/probe.html') { body = PAGE; type = TYPES['.html']; }
  else if (url.startsWith('/boss/') && scratch[url.slice(6, -3)]) { body = scratch[url.slice(6, -3)]; type = TYPES['.js']; }
  else if (url.startsWith('/extra/') && extras[url.slice(7)]) { body = extras[url.slice(7)].buf; type = TYPES['.js']; }
  else if (/^\/public\/(wb\/[a-z-]+|game-core)\.js$/.test(url)) {
    const f = join(ROOT, url.slice(1));
    if (existsSync(f)) { body = readFileSync(f); type = TYPES[extname(f)]; }
  }
  if (body === null) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
});
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let chrome = null, prof = null;
const cleanup = () => {
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server.close(); } catch {}
  try { prof && rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
};
process.on('exit', cleanup);
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });

const appPort = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const dbg = await freePort();
prof = join(tmpdir(), `cc-pose-probe-${dbg}`);
rmSync(prof, { recursive: true, force: true });
chrome = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${dbg}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
    const p = list.find((t) => t.type === 'page');
    if (p && p.webSocketDebuggerUrl) wsUrl = p.webSocketDebuggerUrl;
  } catch {}
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) throw new Error('pose-probe: Chrome never offered a page to drive');
const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
let seq = 0;
const pend = new Map();
ws.on('message', (data) => {
  const m = JSON.parse(String(data));
  const p = pend.get(m.id);
  if (!p) return;
  pend.delete(m.id);
  if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++seq;
  const timer = setTimeout(() => { pend.delete(i); reject(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pend.set(i, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  return r.result.value;
};

await send('Page.enable');
await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/probe.html` });
for (let i = 0; i < 100; i++) { if (await ev('window.__ready === true').catch(() => false)) break; await sleep(100); }
if (!(await ev('window.__ready === true'))) throw new Error('pose-probe: the probe page never loaded its modules');

// ---- In the page: one view's poses, normalised and derived ------------------------------------
// Rounded to 1e-6: the test compares within 0.001.
const IN_PAGE = String.raw`window.__probe = (id, arena, view, T, n) => {
  const FW = ${FW}, FH = ${FH}, WW = 12000, WH = 5520, U = Math.min(WH * 0.08, WW * 0.0368);
  const B = window.WB_BOSSES[id], R = globalThis.__WB_PROBE_RIG, G = window.__groundY01;
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const o = { reduced: false, labels: false, ground: (x01) => G(arena, x01) };
  const cv = document.createElement('canvas');
  const scratchCv = document.createElement('canvas');
  // The art fields a module pose may carry (boss-cratermaw.js API header): copied as they are, except
  // the pixel ones, normalised (ruling C9-F1). hp, reduced, u and groundAt are the drawing page's.
  const KEEP = ['face', 'yaw', 'orbit', 'act', 'phase', 'size', 'pitch', 'bank', 'depth', 'squash', 'burrow', 'vent', 'atk', 'slam', 'roll', 'jets', 'spin', 'spread', 'charge', 'browLift', 'mawExt'];
  // A field the probe does not know would go unchecked: it stops the run instead.
  const KNOWN = new Set([...KEEP, 't', 'x', 'groundY', 'u', 'alt', 'arms', 'hp', 'reduced', 'groundAt']);
  const art = (s) => {
    for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(view + ': the pose has a field the probe does not know: ' + k);
    const a = { t: s.t, x01: s.x / FW, groundY01: s.groundY / FH };
    if (s.alt != null) a.alt = s.alt / s.u;
    for (const k of KEEP) if (s[k] !== undefined) a[k] = s[k];
    if (Array.isArray(s.arms)) a.arms = s.arms.slice();
    return a;
  };
  // The pose a, drawn at the world frame: what the fight's boss is at that moment.
  const worldS = (a, size) => {
    const s = Object.assign({}, a, { x: a.x01 * WW, groundY: a.groundY01 * WH, u: U, reduced: false, hp: 1, groundAt: (x) => G(arena, Math.min(1, Math.max(0, x / WW))) * WH });
    delete s.x01; delete s.groundY01;
    if (a.alt != null) s.alt = a.alt * U;
    if (size) s.size = size;
    return s;
  };
  const derive = (a, mega, size) => {
    const s = worldS(a, size);
    const keep = window.WB_POSE_PROBE; window.WB_POSE_PROBE = null;
    scratchCv.width = 8; scratchCv.height = 8;
    const g = scratchCv.getContext('2d');
    let res;
    try { res = (mega ? B.drawMega : B.draw)(g, s); } finally { window.WB_POSE_PROBE = keep; }
    const V = res.V, st = res.st, H = res.H;
    const F0 = R.frm(V, R.pose(), [0, -50, 0]);
    const bx = R.PX(F0, 0, -50, 0), by = R.PY(F0, 0, -50, 0), tx = R.PX(F0, 0, -100, 0), ty = R.PY(F0, 0, -100, 0);
    const part = (A) => {
      const F = A.F, J = A.J;
      const ox = R.PX(F, 0, 0, 0), oy = R.PY(F, 0, 0, 0), wx = R.PX(F, J.wx, J.wy, 0), wy = R.PY(F, J.wx, J.wy, 0);
      return [ox / WW, oy / WH, Math.atan2(wy - oy, wx - ox), F.p];
    };
    const near = V.near;
    const armR = near === 1 ? st.armNear : st.armFar, armL = near === 1 ? st.armFar : st.armNear;
    const c = (mega ? B.coreAtMega : B.coreAt)(s);
    return {
      x01: bx / WW, y01: by / WH, r01: H / 2 / WH, facing: near, hidden: Math.min(1, Math.max(0, s.burrow || 0)) >= 1,
      body: [bx / WW, by / WH, Math.atan2(ty - by, tx - bx), F0.p], armR: part(armR), armL: part(armL),
      weak: [c.x / WW, c.y / WH, c.r / WH],
      base: [s.x / WW, (s.groundY - (s.alt || 0)) / WH], H,
    };
  };
  const nums = (d) => [d.x01, d.y01, d.r01, ...d.body, ...d.armR, ...d.armL, ...d.weak];
  const out = [];
  let sizeErr = 0;
  for (let i = 0; i < n; i++) {
    const t = T + i / ${FPS} + 0.001;
    cv.width = FW; cv.height = FH;
    const got = [];
    window.WB_POSE_PROBE = got;
    try { B.scene(cv.getContext('2d'), FW, FH, t, view, o); } finally { window.WB_POSE_PROBE = null; }
    if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
    const e = got[0];
    if (e.id !== id) throw new Error(view + ' t ' + t + ': an entry of ' + e.id);
    const a = art(e.s);
    const d = derive(a, e.mega, null);
    // S and L: M's offsets from (x, groundY - alt), rescaled by the height ratio
    if (!e.mega) {
      const m = derive(a, false, 'M'), mn = nums(m);
      for (const z of ['S', 'L']) {
        const q = derive(a, false, z), k = q.H / m.H, qn = nums(q);
        const exp = mn.map((v, j) => {
          if (j === 0 || j === 3 || j === 7 || j === 11 || j === 15) return m.base[0] + k * (v - m.base[0]);
          if (j === 1 || j === 4 || j === 8 || j === 12 || j === 16) return m.base[1] + k * (v - m.base[1]);
          if (j === 2 || j === 17) return v * k;          // r01 and the weak spot's radius
          return v;                                        // rot and scale
        });
        for (let j = 0; j < qn.length; j++) sizeErr = Math.max(sizeErr, Math.abs(qn[j] - exp[j]));
      }
    }
    const tau = ((t % 12) + 12) % 12;
    for (const k of Object.keys(a)) if (typeof a[k] === 'number') a[k] = r6(a[k]);
    if (a.arms) a.arms = a.arms.map(r6);
    out.push({
      tau, mega: !!e.mega, a,
      d: { x01: r6(d.x01), y01: r6(d.y01), r01: r6(d.r01), facing: d.facing, hidden: d.hidden, body: d.body.map(r6), armR: d.armR.map(r6), armL: d.armL.map(r6), weak: d.weak.map(r6) },
    });
  }
  return { out, sizeErr };
};
// one pose of a view at exactly scene time t (the probe reads the Undermine's lock point from it)
window.__probeOne = (id, arena, view, t) => {
  const B = window.WB_BOSSES[id], G = window.__groundY01;
  const cv = document.createElement('canvas'); cv.width = ${FW}; cv.height = ${FH};
  const got = [];
  window.WB_POSE_PROBE = got;
  try { B.scene(cv.getContext('2d'), ${FW}, ${FH}, t, view, { reduced: false, labels: false, ground: (x01) => G(arena, x01) }); } finally { window.WB_POSE_PROBE = null; }
  if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
  const s = got[0].s;
  return { x01: s.x / ${FW}, act: s.act, burrow: s.burrow };
};
// The Crystal Scorpion's view poses (C9b), normalised and derived: rows of {tau, mega, a, d: [M, S, L]}
// (the mega form: [its own]). Every part frame is the C9/C10 contract of ruling C9-F4, written out in
// public/wb/boss-script.js: the body from the body frame's origin along its forward axis, the tail from
// its root to the stinger's point (the first tail), each claw from its shoulder to the fixed finger's tip,
// scale the camera's perspective factor at the joint.
window.__probeScorpion = (arena, view, T, n, loop) => {
  const FW = ${FW}, FH = ${FH}, WW = 12000, WH = 5520, U = Math.min(WH * 0.08, WW * 0.0368);
  const B = window.WB_BOSSES.scorpion, R = globalThis.__WB_PROBE_RIG_SCORPION, G = window.__groundY01;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);
  const o = { reduced: false, labels: false, ground: (x01) => G(arena, x01) };
  const Gw = (x) => G(arena, Math.min(1, Math.max(0, x / WW))) * WH;
  const wcam = R.makeCam(WW * 0.5, Gw(WW * 0.5), U * R.BK);
  // a point the view draws, moved to the world frame: the same frame fractions, the same depth (C9-F1)
  const toWorld = (vcam, p) => { const q = R.P2(vcam, p); return R.unproject(wcam, (q[0] / FW) * WW, (q[1] / FH) * WH, p[2]); };
  const KEEP = ['act', 'phase', 'size', 'gaitHz', 'atk', 'rear', 'open', 'haze', 'back', 'aimK', 'charge', 'spread', 'plateOpen', 'crouch', 'shadowH', 'guard'];
  const POINTS = ['aim', 'shadowAt'];
  // A field the probe does not know would go unchecked: it stops the run instead. cam and rootAt are the
  // view's camera and root path (normalised into root), hp and reduced the drawing page's.
  const KNOWN = new Set([...KEEP, ...POINTS, 'aim2', 't', 'cam', 'rootAt', 'root', 'hp', 'reduced']);
  const art = (s) => {
    for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(view + ': the pose has a field the probe does not know: ' + k);
    const vc = s.cam, r = typeof s.rootAt === 'function' ? s.rootAt(s.t) : s.root;
    const a = { t: s.t, root: { o: toWorld(vc, r.o), F: r.F.slice(), U: r.U.slice() } };
    for (const k of KEEP) if (s[k] !== undefined) a[k] = Array.isArray(s[k]) ? s[k].slice() : s[k];
    for (const k of POINTS) if (s[k] !== undefined) a[k] = toWorld(vc, s[k]);
    if (s.aim2 !== undefined) a.aim2 = s.aim2.map((p) => toWorld(vc, p));
    return a;
  };
  const scr = document.createElement('canvas'); scr.width = 8; scr.height = 8;
  // The pose a, drawn at the world frame through the module's own draw / drawMega, at a size.
  const derive = (a, mega, size) => {
    const s = Object.assign({}, a, { cam: wcam, u: U, hp: 1, reduced: false });
    if (size) s.size = size;
    const keep = window.WB_POSE_PROBE; window.WB_POSE_PROBE = null;
    let info;
    try { info = (mega ? B.drawMega : B.draw)(scr.getContext('2d'), s); } finally { window.WB_POSE_PROBE = keep; }
    const P = (p) => R.P2(wcam, p);
    const part = (j, b) => { const oj = P(j), ob = P(b); return [oj[0] / WW, oj[1] / WH, Math.atan2(ob[1] - oj[1], ob[0] - oj[0]), R.fOf(wcam, j)]; };
    const Bf = info.B, body = part(Bf.o, R.fPt(Bf, 1, 0, 0));
    const claw = (sd) => part(R.fPt(Bf, 0.95, -0.03, (sd ? -1 : 1) * 0.3), info.claws[sd].tip);
    const H = (mega ? 2 : 1) * B.heightPx(s), c = info.core;
    return [body[0], body[1], R.vdot(R.vnorm(info.root.c), wcam.V) >= 0 ? 1 : -1, false,
      ...body, ...part(info.tails[0].segs[0].o, info.tails[0].tip), ...claw(0), ...claw(1), c.x / WW, c.y / WH, c.r / WH, H / 2 / WH];
  };
  const out = [];
  const cv = document.createElement('canvas');
  for (let i = 0; i < n; i++) {
    const t = T + i / ${FPS} + 0.001;
    cv.width = FW; cv.height = FH;
    const got = [];
    window.WB_POSE_PROBE = got;
    try { B.scene(cv.getContext('2d'), FW, FH, t, view, o); } finally { window.WB_POSE_PROBE = null; }
    if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
    const e = got[0];
    if (e.id !== 'scorpion') throw new Error(view + ' t ' + t + ': an entry of ' + e.id);
    const a = art(e.s);
    const d = e.mega ? [derive(a, true, null)] : ['M', 'S', 'L'].map((z) => derive(a, false, z));
    out.push({ tau: ((t % loop) + loop) % loop, mega: !!e.mega, a: deep(a), d: d.map(deep) });
  }
  return out;
};
// The Neon Hydra's view poses (C9c), normalised and derived: rows of {tau, mega, a, d} (d at the view's own
// size, M, or the mega form's). The module's QA pass-through hands over the scene's own body pose P (poseS)
// in the view's pixels; normalised (C9-F1) to the WORLD frame: its ground point (x, G) at the same frame
// fractions, every other pixel value (the cable run's and the cables' ends, sags and lengths) its offset
// from it times f = U / u (u the pose's own tank height, poseS: the body at its approved tank heights in
// the world, the mega view's eased camera left to the fight's), and k with it; design units (the heads'
// offsets and flight positions, the spire) as they are. P.t, the scene's loop time, is the scene's own
// clock t instead: the module's bobs and breathing (rigOf, coilPt) read it, and a fight's clock runs on
// through the demo loop's wrap. A dart's head is aimed by applyAim from where the rig has it, so it is
// aimed again at that clock with the module's own applyAim and the scene's own stage: the aimed heads
// (lunge and aimX, from salvoHeadOv over a head with no offsets of its own) are first re-aimed at the
// scene's loop time and must give the scene's heads exactly. Its camera is the default one at (x, G, k) (checked), so it is left out,
// as rigOf then makes it; the mega view's eye distance differs (kRef), carried as camO. hp and stage are
// the drawing page's; act and phase are the pose's own fields (s.act, s.phase); a head's lunge and aimX
// are spent by applyAim (its dhd, dp, dx, dy, dz), so each head is kept as the fields rigOf reads, every
// one present (0 or false where the scene sets none). Every part frame is the C9/C10 contract of ruling
// C9-F4, written out in public/wb/boss-script.js: the body from the collar (the rig's R.C, where the
// necks join, at half the hydra's height) up the world's vertical; each head from its origin (xf.o) along
// its forward axis (one head unit); scale the perspective factor at the joint. The weak spot is the middle
// head's core (rigOf's H.core) inside the circle round its gold diamond, half its length (CORE_PTS 5.4 to
// 13.8 head units, :1234) at the head's own scale H.hs.
window.__probeHydra = (arena, view, T, n, loop, checks) => {
  const FW = ${FW}, FH = ${FH}, WW = 12000, WH = 5520, U = Math.min(WH * 0.08, WW * 0.0368);
  const B = window.WB_BOSSES.hydra, R = globalThis.__WB_PROBE_RIG_HYDRA, G = window.__groundY01;
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : typeof v === 'number' ? r6(v) : v);
  const o = { reduced: false, labels: false, ground: (x01) => G(arena, x01) };
  // A field the probe does not know would go unchecked: it stops the run instead.
  const KNOWN_S = new Set(['t', 'x', 'groundY', 'u', 'face', 'yaw', 'phase', 'act', 'hp', 'reduced', 'pose', 'size']);
  const KNOWN_P = new Set(['x', 'G', 'k', 't', 'yaw', 'look', 'phase', 'act', 'hp', 'reduced', 'blend', 'cab', 'rig', 'neon', 'spire', 'cam', 'stage', 'cables', 'cableFade', 'flare', 'heads']);
  const KNOWN_H = new Set(['dx', 'dy', 'dz', 'dhd', 'dp', 'jaw', 'charge', 'thrust', 'off', 'wx', 'wy', 'wz', 'whd', 'wp', 'lunge', 'aimX']);
  const cv = document.createElement('canvas');
  const capture = (t) => {
    cv.width = FW; cv.height = FH;
    const got = [];
    window.WB_POSE_PROBE = got;
    try { B.scene(cv.getContext('2d'), FW, FH, t, view, o); } finally { window.WB_POSE_PROBE = null; }
    if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
    if (got[0].id !== 'hydra') throw new Error(view + ' t ' + t + ': an entry of ' + got[0].id);
    return got[0];
  };
  const headN = (h) => {
    for (const k of Object.keys(h)) if (!KNOWN_H.has(k)) throw new Error(view + ': a head has a field the probe does not know: ' + k);
    const q = { dx: h.dx || 0, dy: h.dy || 0, dz: h.dz || 0, dhd: h.dhd || 0, dp: h.dp || 0, jaw: h.jaw || 0, charge: h.charge || 0, thrust: h.thrust || 0, off: !!h.off };
    if (h.off) Object.assign(q, { wx: h.wx, wy: h.wy, wz: h.wz, whd: h.whd, wp: h.wp || 0 });
    return q;
  };
  const scene = () => R.cache.get(view + '|' + FW + '|' + FH + '|0|' + R.groundSig(o));   // the scene's layout, cached by its first draw
  const OFFS = ['dx', 'dy', 'dz', 'dhd', 'dp'];
  // the heads aimed at the scene's clock tScene (the scene aimed them at P.t, its loop time)
  const reaim = (P, tScene) => {
    if (!P.heads.some((h) => h.lunge && h.aimX != null && !h.off)) return P.heads;
    const sc = scene();
    if (!sc) throw new Error(view + ': no cached scene to aim with');
    const pre = P.heads.map((h) => {
      if (!(h.lunge && h.aimX != null && !h.off)) return h;
      const q = Object.assign({}, h);
      for (const f of OFFS) delete q[f];
      return q;
    });
    const again = R.applyAim(P, R.HYDRA, pre, sc);
    again.forEach((h, i) => { for (const f of [...OFFS, 'jaw', 'charge']) if ((h[f] || 0) !== (P.heads[i][f] || 0)) throw new Error(view + ': head ' + i + ' re-aimed at the loop time is not the scene\'s (' + f + ')'); });
    return R.applyAim(Object.assign({}, P, { t: tScene }), R.HYDRA, pre, sc);
  };
  const art = (e, tScene) => {
    const s = e.s, P = s.pose;
    for (const k of Object.keys(s)) if (!KNOWN_S.has(k)) throw new Error(view + ': the pose has a field the probe does not know: ' + k);
    for (const k of Object.keys(P)) if (!KNOWN_P.has(k)) throw new Error(view + ': the body pose has a field the probe does not know: ' + k);
    const heads = e.mega ? P.heads : reaim(P, tScene);
    const C = P.cam;
    if (!(C.x === P.x && C.G === P.G && C.k === P.k && Math.abs(C.cp - Math.cos(R.PITCH)) < 1e-15 && C.oc === 1 && C.os === 0 && C.yh === R.HORIZ)) throw new Error(view + ': the camera is not the default one at the pose');
    if (!e.mega && Math.abs(C.D - R.EYE * P.k) > 1e-9) throw new Error(view + ': the camera\'s eye is not the default one');
    const f = U / s.u, X0 = (P.x / FW) * WW, G0 = (P.G / FH) * WH;
    const X = (x) => X0 + (x - P.x) * f, Y = (y) => G0 + (y - P.G) * f;
    const cb = (c) => ({ ax: X(c.ax), ay: Y(c.ay), bx: X(c.bx), by: Y(c.by), sag: c.sag * f });
    const Pw = { t: tScene, x: X0, G: G0, k: P.k * f, yaw: P.yaw, look: P.look, blend: P.blend,
      cab: P.cab ? Object.assign(cb(P.cab), { xh: X(P.cab.xh), dir: P.cab.dir, L: P.cab.L * f, lam: P.cab.lam * f, slide: P.cab.slide * f }) : null,
      rig: P.rig, neon: P.neon, spire: Object.assign({}, P.spire), cables: P.cables ? P.cables.map(cb) : null, cableFade: P.cableFade, reduced: P.reduced, heads: heads.map(headN) };
    if (P.flare !== undefined) Pw.flare = P.flare;
    if (e.mega) Pw.camO = { kRef: (C.D / R.EYE) * f };
    const a = { t: tScene, x01: P.x / FW, groundY01: P.G / FH, face: s.face, yaw: s.yaw, act: s.act, pose: Pw };
    if (s.phase !== undefined) a.phase = s.phase;
    if (s.size !== undefined) a.size = s.size;
    return a;
  };
  // the size rule: drawPose (:3585-3594) scales the whole pose about its ground point, here as a pose
  const sized = (P, q) => {
    const X = (x) => P.x + (x - P.x) * q, Y = (y) => P.G + (y - P.G) * q;
    const cb = (c) => ({ ax: X(c.ax), ay: Y(c.ay), bx: X(c.bx), by: Y(c.by), sag: c.sag * q });
    const out = Object.assign({}, P, { k: P.k * q, cab: P.cab ? Object.assign(cb(P.cab), { xh: X(P.cab.xh), dir: P.cab.dir, L: P.cab.L * q, lam: P.cab.lam * q, slide: P.cab.slide * q }) : null, cables: P.cables ? P.cables.map(cb) : null });
    if (P.camO) out.camO = { kRef: P.camO.kRef * q };
    return out;
  };
  const derive = (a, mega, q) => {
    const Pw = q === 1 ? a.pose : sized(a.pose, q);
    const rig = R.rigOf(Object.assign({}, Pw), mega ? R.OVER : R.HYDRA), C = rig.C3;
    const up = R.pj(C, rig.C.w[0], rig.C.w[1] + 1, rig.C.w[2], {});
    const body = [rig.C.x / WW, rig.C.y / WH, Math.atan2(up.y - rig.C.y, up.x - rig.C.x), rig.C.s];
    const idx = mega ? [3, 4, 5] : [0, 1, 2];
    const head = (i) => { const H = rig.heads[i], p = R.xfP(H.xf, [1, 0, 0]), e = R.pj(C, p[0], p[1], p[2], {}); return [H.x / WW, H.y / WH, Math.atan2(e.y - H.y, e.x - H.x), H.s]; };
    const Hm = rig.heads[idx[1]];
    return { x01: body[0], y01: body[1], facing: a.face, hidden: false, body, headL: head(idx[0]), headM: head(idx[1]), headR: head(idx[2]),
      weak: [Hm.core.x / WW, Hm.core.y / WH, (((13.8 - 5.4) / 2) * Hm.hs) / WH], base: [Pw.x / WW, Pw.G / WH] };
  };
  const nums = (d) => [d.x01, d.y01, ...d.body, ...d.headL, ...d.headM, ...d.headR, ...d.weak];
  const out = [];
  let sizeErr = 0;
  for (let i = 0; i < n; i++) {
    const t = T + i / ${FPS} + 0.001;
    const e = capture(t);
    const a = art(e, t), d = derive(a, e.mega, 1);
    // S and L: M's offsets from the ground point times the size ratio (drawPose's own rule), checked
    // against the module's rig drawn at that size
    if (!e.mega) {
      const mn = nums(d);
      for (const z of ['S', 'L']) {
        const q = R.SIZE_MUL[z] / R.SIZE_MUL.M, qn = nums(derive(a, false, q));
        const exp = mn.map((v, j) => {
          if (j === 0 || j === 2 || j === 6 || j === 10 || j === 14 || j === 18) return d.base[0] + q * (v - d.base[0]);
          if (j === 1 || j === 3 || j === 7 || j === 11 || j === 15 || j === 19) return d.base[1] + q * (v - d.base[1]);
          if (j === 20) return v * q;                    // the weak spot's radius
          return v;                                      // rot and scale
        });
        for (let j = 0; j < qn.length; j++) sizeErr = Math.max(sizeErr, Math.abs(qn[j] - exp[j]));
      }
    }
    out.push({ tau: ((t % loop) + loop) % loop, mega: !!e.mega, a: deep(a), d: deep(d) });
  }
  // the timeline's moments agree with the poses: the head each record names fires there
  for (const [tc, hi] of checks) {
    const h = capture(T + tc).s.pose.heads[hi];
    if (!((h.jaw || 0) >= 0.5 || (h.charge || 0) >= 0.5)) throw new Error(view + ': at ' + tc + ' s head ' + hi + ' does not fire (jaw ' + h.jaw + ', charge ' + h.charge + ')');
  }
  return { out, sizeErr, r01: R.HEIGHTS[view === 'mega' ? 'mega' : 'M'] * U / 2 / WH };
};
// Stormwing's view poses (C9d), normalised and derived: rows of {tau, mega, a, d: [M, S, L]} (the mega form:
// [its own]). The views' s is in the frame's pixels: x and groundY become frame fractions (x01, groundY01),
// vx (the sky raid's px a second) tank heights a second (vx / u, u the view's own tank height); alt is in
// hover units (u x 4.0 / 2.6 each) already, a height in the view's tank heights, so it stays (ruling C9-F1:
// the views' camera ease is the fight camera's). t, the views' loop time, is the scene's own clock instead
// (as the Hydra's: the fight's clock runs on through the demo loop's wrap, where the art restarts its wing
// beat). A Broadside's barrels are the module's own aim (P1.setup :3120-3135) solved again at the world
// frame, from the boss at its world scale and at each size, at the fire moment's pose on that clock; the
// page first proves the same code, run at the view as the view ran it, gives the view's own angles. Every
// part frame is the C9/C10 contract of ruling C9-F4 (public/wb/boss-script.js): the body from the body
// frame's origin (the hip, Mb3) up its own -y; each wing from its shoulder (wingPlane's S3) to its wrist
// (Wr3), wingL the rig's +z (its left) wing, wingR its -z; scale the camera's perspective factor at the
// joint times s.scale (the sky raid's depth). The weak spot is bossInfo's (the chest turbine on the flank
// toward the viewer), checked against what draw / drawMega return.
window.__probeStormwing = (arena, view, T, n, loop) => {
  const FW = ${FW}, FH = ${FH}, WW = 12000, WH = 5520, U = Math.min(WH * 0.08, WW * 0.0368);
  const B = window.WB_BOSSES.stormwing, R = globalThis.__WB_PROBE_RIG_STORMWING, G = window.__groundY01;
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : typeof v === 'number' ? r6(v) : v);
  const o = { reduced: false, labels: false, ground: (x01) => G(arena, x01) };
  // groundFn (:2186-2194) with the arena's ground, at the view and at the world frame
  const gnd = (w, h) => (x) => { const v = +G(arena, Math.min(1, Math.max(0, x / w))); if (!isFinite(v)) throw new Error('the arena ground is not finite at ' + x); return v > 1.5 ? v : v * h; };
  const Gv = gnd(FW, FH), Gw = gnd(WW, WH);
  const KEEP = ['yaw', 'headYaw', 'tailYaw', 'roll', 'spread', 'size', 'phase', 'act', 'alt', 'charge', 'barrels', 'recoil', 'scale', 'dim', 'bay', 'vx', 'jaw', 'pitch', 'podAim'];
  // A field the probe does not know would go unchecked: it stops the run instead. u, hp and reduced are the
  // drawing page's.
  const KNOWN = new Set([...KEEP, 't', 'x', 'groundY', 'u', 'hp', 'reduced']);
  const cv = document.createElement('canvas'), scr = document.createElement('canvas'); scr.width = 8; scr.height = 8;
  const capture = (t) => {
    cv.width = FW; cv.height = FH;
    const got = [];
    window.WB_POSE_PROBE = got;
    try { B.scene(cv.getContext('2d'), FW, FH, t, view, o); } finally { window.WB_POSE_PROBE = null; }
    if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
    if (got[0].id !== 'stormwing') throw new Error(view + ' t ' + t + ': an entry of ' + got[0].id);
    return got[0];
  };
  // the view's own setup: its timeline's moments and markers, read from it
  const V = { p1: R.P1, p2: R.P2, p3: R.P3, mega: R.PG }[view], L = V.setup(FW, FH, o, false);
  const timeline = [];
  if (view === 'p1') for (const v of L.volleys) timeline.push({ weapon: 'broadside', a: v.fire - 1.5, i: v.fire + v.shells[0].T, markers: v.xs.map((x) => ({ k: 'circle', x01: x })) });
  if (view === 'p2') timeline.push({ weapon: 'carpet_bomb', a: L.stripT - 1.5, i: L.stripT, markers: [{ k: 'strip', x01: [L.stripA / FW, L.stripB / FW] }] });
  if (view === 'p3') for (const c of L.chains) timeline.push({ weapon: 'chain_lightning', a: c.t - 1.5, i: c.t, markers: [{ k: 'chain' }] });
  if (view === 'mega') for (const r of L.rails) { const i = r.shots[0].tf + r.shots[0].T; timeline.push({ weapon: 'railstorm', a: r.lock, i, lock: r.lock + 0.4 * (i - r.lock), markers: r.shots.map((S) => ({ k: 'circle', x01: S.x / FW })) }); }
  // the module's aim (P1.setup :3120-3135), as public/wb/boss-script.js aimFan runs it, through the muzzles
  // of the module's own bossInfo
  const muzzles = (s) => { const Rr = R.rig(s); return R.bossInfo(Rr, R.bossCam(Rr, s)).muzzles; };
  const aimOf = (s0, xs, Gf, h, face) => {
    const g = h * 1.7;
    let angs = [0.1, 0.25, 0.4, 0.55, 0.7];
    for (let it = 0; it < 3; it++) {
      const m = muzzles(Object.assign({}, s0, { barrels: angs }));
      angs = xs.map((x, i) => { const tx = x, ty = Gf(tx), T2 = 0.95 + i * 0.03; const v = [(tx - m[i].x) / T2, (ty - m[i].y - 0.5 * g * T2 * T2) / T2]; return Math.atan2(v[1], v[0] * face); });
    }
    return angs;
  };
  const art = (s, t) => {
    for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(view + ': the pose has a field the probe does not know: ' + k);
    const a = { t, x01: s.x / FW, groundY01: s.groundY / FH };
    for (const k of KEEP) if (s[k] !== undefined && s[k] !== null) a[k] = Array.isArray(s[k]) ? s[k].slice() : s[k];
    if (a.vx !== undefined) a.vx = s.vx / s.u;
    return a;
  };
  // the pose a at the world frame and a size (the mega form through megaS), as the fight's boss is drawn
  const worldS = (a, size, mega) => {
    const s = { t: a.t, x: a.x01 * WW, groundY: a.groundY01 * WH, u: U, hp: 1, reduced: false };
    for (const k of KEEP) if (a[k] !== undefined) s[k] = Array.isArray(a[k]) ? a[k].slice() : a[k];
    if (a.vx !== undefined) s.vx = a.vx * U;
    if (!mega) s.size = size;
    return s;
  };
  // each volley's barrels at the world frame, per size: proven at the view first
  const aims = {};
  if (view === 'p1') for (const v of L.volleys) {
    const s0 = L.boss(v.fire), again = aimOf(s0, v.xs.map((x) => x * FW), Gv, FH, v.face);
    if (again.some((q, i) => q !== v.angs[i])) throw new Error('p1: the aim run at the view is not the view\'s own (' + again + ' vs ' + v.angs + ')');
    const a0 = art(s0, T + v.fire);
    aims[v.fire] = {};
    for (const z of ['M', 'S', 'L']) aims[v.fire][z] = aimOf(worldS(a0, z, false), v.xs.map((x) => x * WW), Gw, WH, v.face);
  }
  const volleyAt = (lt) => (view === 'p1' ? L.volleys.find((v) => lt >= v.fire - 1.5 && lt < v.fire + 0.6) : null);
  const derive = (a, mega, size, aim) => {
    const s = worldS(a, size, mega);
    if (aim) s.barrels = aim.slice();
    const ms = mega ? R.megaS(s) : s, Rr = R.rig(ms), C = R.bossCam(Rr, ms);
    const zf = C.dir(R.dr3(Rr.Mb3, [0, 0, 1]))[2], sgn = zf >= 0 ? 1 : -1, depth = ms.scale || 1;
    const fr = (j, b) => { const p = C.P(j), q = C.P(b); return [p.x / WW, p.y / WH, Math.atan2(q.y - p.y, q.x - p.x), p.s * depth]; };
    const body = fr([0, Rr.hipY, 0], R.ap3(Rr.Mb3, [0, -1, 0]));
    const wing = (g) => { const P = R.wingPlane(g > 0 ? Rr.wingN : Rr.wingF, g); return fr(P.S3, P.Wr3); };
    const info = R.bossInfo(Rr, C);
    const keep = window.WB_POSE_PROBE; window.WB_POSE_PROBE = null;
    let drawn;
    try { drawn = (mega ? B.drawMega : B.draw)(scr.getContext('2d'), s); } finally { window.WB_POSE_PROBE = keep; }
    if (['x', 'y', 'r'].some((k) => Math.abs(drawn.weak[k] - info.weak[k]) > 1e-9)) throw new Error(view + ': the weak spot derived is not the one ' + (mega ? 'drawMega' : 'draw') + ' draws');
    const H = (mega ? B.heights.mega : B.heights[size]) * U;
    if (Math.abs(H - R.BOSS_S * (mega ? 2 : R.SIZE[size]) * U) > 1e-9) throw new Error('the module\'s heights are not its rig\'s');
    return [body[0], body[1], sgn, false, ...body, ...wing(1), ...wing(-1), info.weak.x / WW, info.weak.y / WH, info.weak.r / WH, H / 2 / WH, ...(aim || [null, null, null, null, null])];
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = T + i / ${FPS} + 0.001;
    const e = capture(t);
    const a = art(e.s, t), lt = ((t % loop) + loop) % loop, v = volleyAt(lt);
    if (!!v !== (a.barrels !== undefined)) throw new Error(view + ' t ' + t + ': barrels outside a volley, or none in one');
    if (v) a.barrels = aims[v.fire].M.slice();
    const d = e.mega ? [derive(a, true, null, null)] : ['M', 'S', 'L'].map((z) => derive(a, false, z, v ? aims[v.fire][z] : null));
    out.push({ tau: lt, mega: !!e.mega, a: deep(a), d: d.map(deep) });
  }
  // the timeline's moments agree with the poses (beyond the act edges, checked outside): the bay is open
  // between the bombs, the horns fully charged at each strike, the pods aimed down at each fire
  const at = (lt) => capture(T + lt).s;
  if (view === 'p2' && !(at(3.2).bay > 0.99)) throw new Error('p2: the bay is not open at 3.2');
  if (view === 'p3') for (const c of L.chains) if (!(at(c.t).charge > 0.999)) throw new Error('p3: the horns are not charged at ' + c.t);
  if (view === 'mega') for (const r of L.rails) if (!(at(r.fire).podAim > 0.71)) throw new Error('mega: the pods are not aimed at ' + r.fire);
  return { out, timeline, r01: B.heights[view === 'mega' ? 'mega' : 'M'] * U / 2 / WH };
};
window.__probeWarden = (arena, view, T, n, loop) => {
  const FW = ${FW}, FH = ${FH}, WW = 12000, WH = 5520, U = Math.min(WH * 0.08, WW * 0.0368);
  const B = window.WB_BOSSES.warden, R = globalThis.__WB_PROBE_RIG_WARDEN, G = window.__groundY01;
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : typeof v === 'number' ? r6(v) : v);
  const o = { reduced: false, labels: false, ground: (x01) => G(arena, x01) };
  // The fields of sceneS / titanS: copied as they are but x, groundY and alt (ruling C9-F1). hp, hit,
  // reduced and u are the drawing page's. A field the probe does not know stops the run.
  const KEEP = ['face', 'headFace', 'turnStep', 'size', 'phase', 'pose', 'lean', 'tilt', 'oz'];
  const KNOWN = new Set([...KEEP, 't', 'x', 'groundY', 'u', 'alt', 'hp', 'hit', 'reduced']);
  const cv = document.createElement('canvas');
  const capture = (t) => {
    cv.width = FW; cv.height = FH;
    const got = [];
    window.WB_POSE_PROBE = got;
    try { B.scene(cv.getContext('2d'), FW, FH, t, view, o); } finally { window.WB_POSE_PROBE = null; }
    if (got.length !== 1) throw new Error(view + ' t ' + t + ': ' + got.length + ' probe entries, not 1');
    if (got[0].id !== 'warden') throw new Error(view + ' t ' + t + ': an entry of ' + got[0].id);
    return got[0];
  };
  capture(T + 0.001);
  // the scene just drawn (getScene caches it on o.ground): its layout, the temple camera craned up (the
  // arena drawn at w x hV, its ground L.G in this frame's pixels, craneFrame :2171-2181), and its markers
  const S = R.getScene(view, FW, FH, o), L = S.L;
  if (!(L.hV >= FH)) throw new Error(view + ': no craned frame');
  if (view !== 'mega' && L.u !== R.battleU(FW, FH)) throw new Error(view + ': the view is not at the fight camera\'s scale');
  const lands = S.fx.filter((f) => f.layer === 'marker').map((f) => {
    if (f.dur !== 1.5) throw new Error(view + ': a marker shown ' + f.dur + ' s, not 1.5 s, before it lands');
    return f.t0 + f.dur;
  }).sort((p, q) => p - q);
  const art = (s, t) => {
    for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(view + ': the pose has a field the probe does not know: ' + k);
    if (Math.abs(s.groundY - L.G(s.x)) > 1e-9) throw new Error(view + ' t ' + t + ': the boss does not stand on the view\'s ground');
    // the ground point: x a fraction of the frame's width, groundY of the craned arena's height (the
    // crane is the fight camera's, C9-F1); alt in tank heights of the view
    const a = { t, x01: s.x / FW, groundY01: s.groundY / L.hV };
    if (s.alt != null) a.alt = s.alt / s.u;
    for (const k of KEEP) if (s[k] !== undefined) a[k] = k === 'pose' ? Object.assign({}, s.pose) : s[k];
    return a;
  };
  // the pose a at the world frame and a size, as the fight's boss is drawn (the Titan at its own)
  const worldS = (a, size, mega) => {
    const s = { t: a.t, x: a.x01 * WW, groundY: a.groundY01 * WH, u: U, hp: 1, reduced: false };
    for (const k of KEEP) if (a[k] !== undefined) s[k] = k === 'pose' ? Object.assign({}, a.pose) : a[k];
    if (a.alt !== undefined) s.alt = a.alt * U;
    if (!mega) s.size = size;
    return s;
  };
  // draw (:3719-3729) and drawMega (:3736-3742) up to the rig they hand the figure (drawWardenFigure
  // :1309-1316: q.altU = q.alt / K, wardenRig(q)), and figPt (:1331) with its perspective factor
  const derive = (a, mega, size) => {
    const s = worldS(a, size, mega);
    const H = mega ? R.titanRigH(U) : R.BOSS_S * U * R.SIZE_MUL[size];
    if (!mega && Math.abs(H - B.heights[size] * U) > 1e-9) throw new Error('the module\'s heights are not its rig\'s');
    const q = mega ? R.titanQ(s, H) : R.makeQ(s, H);
    if (!mega && s.oz != null) q.oz3 = s.oz;
    const k = H / 100;
    q.altU = q.alt / k;
    const rig = R.wardenRig(q);
    const P = (p) => { const c = R.mv(R.CAM0, p[0], p[1], p[2]), f = R.F3 / Math.max(R.F3 * 0.25, R.F3 - c[2]); return [s.x + c[0] * f * k, s.groundY + c[1] * f * k, f]; };
    const fr = (j, b) => { const p = P(j), e = P(b); return [p[0] / WW, p[1] / WH, Math.atan2(e[1] - p[1], e[0] - p[0]), p[2]]; };
    // the body: the hips' (0, -50, 0) (half way up its standing height, the waddle and the slam in it),
    // its bone up to (0, -100, 0); each arm (arm1-4 = the rig's UL, UR, LL, LR, :578): its shoulder, its
    // bone to the hand; the weak spot: the core (:810), its circle the core's gold ring (coreArt :957-958,
    // R0 7.2, the ring's outer edge 1.42 R0) at its drawn scale, narrowed to the equal area as the housing
    // turns from the camera (the housing's normal, :811 and :1109)
    const body = fr(R.tP(rig.hips, 0, -50, 0), R.tP(rig.hips, 0, -100, 0));
    const arm = (nm) => fr(rig.arms[nm].s, rig.arms[nm].h);
    const c = P(rig.core), nz = R.mv(R.CAM0, ...R.mv(rig.coreT.m, 0, 0, 1))[2];
    const wr = 7.2 * 1.42 * k * rig.s3 * c[2] * Math.sqrt(Math.max(0, nz));
    return [body[0], body[1], q.mw < 0.5 ? 1 : -1, false, ...body, ...arm('UL'), ...arm('UR'), ...arm('LL'), ...arm('LR'),
      c[0] / WW, c[1] / WH, wr / WH, (mega ? R.MEGA_X : R.BOSS_S * R.SIZE_MUL[size]) * U / 2 / WH];
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = T + i / ${FPS} + 0.001;
    const e = capture(t);
    const a = art(e.s, t), lt = ((t % loop) + loop) % loop;
    const d = e.mega ? [derive(a, true, null)] : ['M', 'S', 'L'].map((z) => derive(a, false, z));
    out.push({ tau: lt, mega: !!e.mega, a: deep(a), d: d.map(deep) });
  }
  return { out, lands, r01: (view === 'mega' ? R.MEGA_X : R.BOSS_S * R.SIZE_MUL.M) * U / 2 / WH };
};`;
await ev(IN_PAGE);

mkdirSync(OUT, { recursive: true });
const n = 12 * FPS;
const DERIVED = ['x01', 'y01', 'facing', 'hidden', ...['body', 'armR', 'armL'].flatMap((p) => ['x01', 'y01', 'rot', 'scale'].map((k) => `${p}.${k}`)), 'weak.x01', 'weak.y01', 'weak.r01'];
const timelineOf = (V) => V.timeline.map((r) => ({ ...r }));
// The timeline's moments agree with the poses: the first frame after every beat's edge shows the act
// that beat starts with (a frame exactly on an edge can fall either side of it, the scene's tau being
// (T + i / 30) % loop in floating point).
function checkEdges(id, view, V, samples) {
  for (const [edge, act] of V.edges) {
    const s = samples.find((x) => x.tau > edge + 1e-9);
    if (!s || s.tau - edge > 1 / FPS + 1e-9 || s.a.act !== act) throw new Error(`${id} ${view}: just after ${edge} s the act is ${s && s.a.act}, not ${act}`);
  }
}
// A boss drawn at every size (the Scorpion): rows [tau, ...art (null where the pose has no such field),
// ...derived at each of derivedSizes]; r01 depends on the size alone, so the view's own (M) is kept once too.
const DERIVED_DRAWN = ['x01', 'y01', 'facing', 'hidden', ...['body', 'tail', 'clawL', 'clawR'].flatMap((p) => ['x01', 'y01', 'rot', 'scale'].map((k) => `${p}.${k}`)), 'weak.x01', 'weak.y01', 'weak.r01', 'r01'];
async function probeDrawn(id, def, fixture) {
  for (const [view, V] of Object.entries(def.views)) {
    const samples = await ev(`window.__probeScorpion(${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T}, ${V.loop * FPS}, ${V.loop})`);
    if (samples.some((x) => x.mega !== V.mega)) throw new Error(`${id} ${view}: an entry of the wrong form`);
    checkEdges(id, view, V, samples);
    const r01 = samples[0].d[0][DERIVED_DRAWN.length - 1];
    if (samples.some((x) => x.d[0][DERIVED_DRAWN.length - 1] !== r01)) throw new Error(`${id} ${view}: r01 changes within the view`);
    const artCols = [...new Set(samples.flatMap((x) => Object.keys(x.a)))];
    const rows = samples.map((x) => [x.tau, ...artCols.map((k) => (x.a[k] === undefined ? null : x.a[k])), ...x.d.flat()]);
    fixture.views[view] = { loop: V.loop, T: V.T, phase: V.phase, mega: V.mega, timeline: timelineOf(V), r01, artCols, derivedCols: DERIVED_DRAWN, derivedSizes: V.mega ? ['M'] : ['M', 'S', 'L'], rows };
    console.log(`  ${id} ${view}: ${samples.length} poses`);
  }
  fixture.sizes = { rule: 'each size drawn: derivedSizes lists the sizes whose derived columns follow the art columns in each row, in that order (the mega form: its own)' };
  fixture.source.extras = def.extras.map((x) => ({ file: `.superpowers/sdd3/wb-preview/.qa/p0/ckpt/${x.ckpt}/shared/${x.file}`, sha1: pinned.get(`${x.ckpt}/${x.file}`) }));
}
// A boss whose module draws a scene's own pose (the Hydra, s.pose): rows [tau, ...art (null where the pose
// has no such field), ...derived at M (the mega form: its own)]; S and L are M rescaled about the ground
// point, the module's own rule (drawPose), checked against its rig at each size.
const DERIVED_POSE = ['x01', 'y01', 'facing', 'hidden', ...['body', 'headL', 'headM', 'headR'].flatMap((p) => ['x01', 'y01', 'rot', 'scale'].map((k) => `${p}.${k}`)), 'weak.x01', 'weak.y01', 'weak.r01'];
async function probePose(id, def, fixture) {
  let sizeErr = 0;
  for (const [view, V] of Object.entries(def.views)) {
    const checks = V.timeline.map((r) => r.check);
    const r = await ev(`window.__probeHydra(${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T}, ${V.loop * FPS}, ${V.loop}, ${JSON.stringify(checks)})`);
    sizeErr = Math.max(sizeErr, r.sizeErr);
    const samples = r.out;
    if (samples.some((x) => x.mega !== V.mega)) throw new Error(`${id} ${view}: an entry of the wrong form`);
    const artCols = [...new Set(samples.flatMap((x) => Object.keys(x.a)))];
    const rows = samples.map((x) => [x.tau, ...artCols.map((k) => (x.a[k] === undefined ? null : x.a[k])),
      x.d.x01, x.d.y01, x.d.facing, x.d.hidden, ...x.d.body, ...x.d.headL, ...x.d.headM, ...x.d.headR, ...x.d.weak]);
    const timeline = V.timeline.map(({ check: _, ...rest }) => rest);
    fixture.views[view] = { loop: V.loop, T: V.T, phase: V.phase, mega: V.mega, timeline, r01: r.r01, artCols, derivedCols: DERIVED_POSE, rows };
    console.log(`  ${id} ${view}: ${samples.length} poses`);
  }
  if (!(sizeErr < 1e-9)) throw new Error(`${id}: S and L are not M rescaled about the ground point (largest error ${sizeErr})`);
  fixture.sizes = { rule: 'S and L: the module\'s own drawPose scales the whole pose about its ground point (x01, groundY01) by SIZE_MUL[size] / SIZE_MUL.M: every position is M\'s offset from it times that ratio; r01 and the weak radius times that ratio; rot and scale unchanged', largestError: sizeErr };
}
// Stormwing (C9d): drawn at every size like the Scorpion (its perspective camera scales a size about no
// single point), with each size's re-aimed Broadside barrels (aim0-4, null outside a volley) after the
// derived columns; the timeline read from the module's own views.
const DERIVED_STORM = ['x01', 'y01', 'facing', 'hidden', ...['body', 'wingL', 'wingR'].flatMap((p) => ['x01', 'y01', 'rot', 'scale'].map((k) => `${p}.${k}`)), 'weak.x01', 'weak.y01', 'weak.r01', 'r01', 'aim0', 'aim1', 'aim2', 'aim3', 'aim4'];
async function probeStorm(id, def, fixture) {
  for (const [view, V] of Object.entries(def.views)) {
    const r = await ev(`window.__probeStormwing(${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T}, ${V.loop * FPS}, ${V.loop})`);
    const samples = r.out;
    if (samples.some((x) => x.mega !== V.mega)) throw new Error(`${id} ${view}: an entry of the wrong form`);
    checkEdges(id, view, V, samples);
    const artCols = [...new Set(samples.flatMap((x) => Object.keys(x.a)))];
    const rows = samples.map((x) => [x.tau, ...artCols.map((k) => (x.a[k] === undefined ? null : x.a[k])), ...x.d.flat()]);
    fixture.views[view] = { loop: V.loop, T: V.T, phase: V.phase, mega: V.mega, timeline: r.timeline, r01: r.r01, artCols, derivedCols: DERIVED_STORM, derivedSizes: V.mega ? ['M'] : ['M', 'S', 'L'], rows };
    console.log(`  ${id} ${view}: ${samples.length} poses`);
  }
  fixture.sizes = { rule: 'each size drawn: derivedSizes lists the sizes whose derived columns follow the art columns in each row, in that order (the mega form: its own); aim0-4 are that size\'s Broadside barrels (the art row\'s barrels are M\'s)' };
}
// The Eclipse Warden (C9e): drawn at every size like the Scorpion (its per-figure perspective scales the
// flying altitude about no single point), its parts body and arm1-4 (the rig's UL, UR, LL, LR); each
// record's moments checked against the view's own markers and poses (see its table above).
const DERIVED_WARDEN = ['x01', 'y01', 'facing', 'hidden', ...['body', 'arm1', 'arm2', 'arm3', 'arm4'].flatMap((p) => ['x01', 'y01', 'rot', 'scale'].map((k) => `${p}.${k}`)), 'weak.x01', 'weak.y01', 'weak.r01', 'r01'];
async function probeWarden(id, def, fixture) {
  for (const [view, V] of Object.entries(def.views)) {
    const r = await ev(`window.__probeWarden(${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T}, ${V.loop * FPS}, ${V.loop})`);
    const samples = r.out;
    if (samples.some((x) => x.mega !== V.mega)) throw new Error(`${id} ${view}: an entry of the wrong form`);
    const timeline = [];
    for (const rec of V.timeline) {
      const { beat, iFrom, ...x } = rec;
      // the impact: the first of its markers to land (a Corona Flare's, read from the view's markers)
      if (iFrom) x.i = Math.min(...r.lands.filter((v) => v > iFrom[0] && v <= iFrom[1]));
      if (!r.lands.some((v) => Math.abs(v - x.i) < 1e-9)) throw new Error(`${id} ${view}: no marker of the view lands at ${x.i} s (${rec.weapon})`);
      if (beat) {
        const [f, rest] = beat, before = samples.filter((s) => s.tau < x.a).pop(), after = samples.filter((s) => s.tau > x.a && s.tau <= x.a + 0.6);
        if (!before || before.a.pose[f] !== rest) throw new Error(`${id} ${view}: ${rec.weapon}'s ${f} is not at rest (${rest}) just before its moment ${x.a}`);
        if (!after.some((s) => s.a.pose[f] !== rest)) throw new Error(`${id} ${view}: ${rec.weapon}'s ${f} never moves in the 0.6 s after its moment ${x.a}`);
      }
      timeline.push(x);
    }
    // every marker the view lays belongs to a record: it lands at the record's impact or within the
    // 0.24 s its volley's later shells take (orbVolley's j x 0.12), or in a Corona Flare's window
    for (const v of r.lands) {
      if (!V.timeline.some((rec) => (rec.iFrom ? v > rec.iFrom[0] && v <= rec.iFrom[1] : v >= rec.i - 1e-9 && v <= rec.i + 0.24 + 1e-9))) throw new Error(`${id} ${view}: a marker landing at ${v} s belongs to no record`);
    }
    const artCols = [...new Set(samples.flatMap((x) => Object.keys(x.a)))];
    const rows = samples.map((x) => [x.tau, ...artCols.map((k) => (x.a[k] === undefined ? null : x.a[k])), ...x.d.flat()]);
    fixture.views[view] = { loop: V.loop, T: V.T, phase: V.phase, mega: V.mega, timeline, r01: r.r01, artCols, derivedCols: DERIVED_WARDEN, derivedSizes: V.mega ? ['M'] : ['M', 'S', 'L'], rows };
    console.log(`  ${id} ${view}: ${samples.length} poses, ${r.lands.length} markers`);
  }
  fixture.sizes = { rule: 'each size drawn: derivedSizes lists the sizes whose derived columns follow the art columns in each row, in that order (the mega form: its own)' };
  fixture.clock = 'the art row\'s t is the scene\'s time, never wrapped: the bobs and the breathing run on the fight\'s clock, through the views\' loop wraps (sceneS hands draw the loop time)';
}
for (const id of ids) {
  const def = BOSSES[id];
  const fixture = {
    about: `The approved ${id} module's own poses (Plan C task C9; rulings C9-F1, C9-F4, C9-F5, C9-F6, RL-6), written by tools/worldboss/pose-probe.mjs. Do not edit: run the probe.`,
    boss: id,
    source: { file: `.superpowers/sdd3/wb-preview/.qa/p0/ckpt/P2/shared/${def.file}`, sha1: pinned.get(`P2/${def.file}`) },
    frame: [FW, FH], world: [12000, 5520], fps: FPS,
    sizes: null,
    views: {},
  };
  if (def.sizes === 'pose') {
    await probePose(id, def, fixture);
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify(fixture) + '\n');
    console.log(`wrote test/fixtures/wb-pose-probe/${id}.json (S/L rescale error ${fixture.sizes.largestError.toExponential(2)})`);
    continue;
  }
  if (def.sizes === 'storm') {
    await probeStorm(id, def, fixture);
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify(fixture) + '\n');
    console.log(`wrote test/fixtures/wb-pose-probe/${id}.json`);
    continue;
  }
  if (def.sizes === 'warden') {
    await probeWarden(id, def, fixture);
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify(fixture) + '\n');
    console.log(`wrote test/fixtures/wb-pose-probe/${id}.json`);
    continue;
  }
  if (def.sizes === 'drawn') {
    await probeDrawn(id, def, fixture);
    writeFileSync(join(OUT, `${id}.json`), JSON.stringify(fixture) + '\n');
    console.log(`wrote test/fixtures/wb-pose-probe/${id}.json`);
    continue;
  }
  let sizeErr = 0;
  for (const [view, V] of Object.entries(def.views)) {
    const r = await ev(`window.__probe(${JSON.stringify(id)}, ${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T}, ${n})`);
    sizeErr = Math.max(sizeErr, r.sizeErr);
    const samples = r.out;
    if (samples.some((x) => x.mega !== V.mega)) throw new Error(`${id} ${view}: an entry of the wrong form`);
    // The timeline's moments agree with the poses: the first frame after every beat's edge shows
    // the act that beat starts with (a frame exactly on an edge can fall either side of it, the
    // scene's tau being (T + i / 30) % 12 in floating point).
    for (const [edge, act] of V.edges) {
      const s = samples.find((x) => x.tau > edge + 1e-9);
      if (!s || s.tau - edge > 1 / FPS + 1e-9 || s.a.act !== act) throw new Error(`${id} ${view}: just after ${edge} s the act is ${s && s.a.act}, not ${act}`);
    }
    const timeline = [];
    for (const r of V.timeline) {
      const x = { ...r };
      if (r.lockFrom != null) {
        // the eruption's pose (k 1.5 exactly): the boss under the locked circle
        const s = await ev(`window.__probeOne(${JSON.stringify(id)}, ${JSON.stringify(def.arena)}, ${JSON.stringify(view)}, ${V.T + r.lockFrom})`);
        if (s.act !== 'fly' || s.burrow !== 1) throw new Error(`${id} ${view}: no eruption pose at ${r.lockFrom} s`);
        x.markers = [{ k: 'circle', x01: s.x01 }];
        delete x.lockFrom;
      }
      timeline.push(x);
    }
    // Rows, not objects, to keep the fixture small: [tau, ...art (null where the pose has no such
    // field), ...derived]. r01 depends on the size alone, so it is the view's, once.
    const r01 = samples[0].d.r01;
    if (samples.some((x) => x.d.r01 !== r01)) throw new Error(`${id} ${view}: r01 changes within the view`);
    const artCols = [...new Set(samples.flatMap((x) => Object.keys(x.a)))];
    const rows = samples.map((x) => [x.tau, ...artCols.map((k) => (x.a[k] === undefined ? null : x.a[k])),
      x.d.x01, x.d.y01, x.d.facing, x.d.hidden, ...x.d.body, ...x.d.armR, ...x.d.armL, ...x.d.weak]);
    fixture.views[view] = { loop: 12, T: V.T, phase: V.phase, mega: V.mega, timeline, r01, artCols, derivedCols: DERIVED, rows };
    console.log(`  ${id} ${view}: ${samples.length} poses`);
  }
  if (!(sizeErr < 1e-9)) throw new Error(`${id}: S and L are not M rescaled about the ground point (largest error ${sizeErr})`);
  fixture.sizes = { rule: 'S and L: every position is M\'s offset from base (x, groundY - alt) times H(size) / H(M); r01 and the weak radius times that ratio; rot and scale unchanged', largestError: sizeErr };
  writeFileSync(join(OUT, `${id}.json`), JSON.stringify(fixture) + '\n');
  console.log(`wrote test/fixtures/wb-pose-probe/${id}.json (S/L rescale error ${sizeErr.toExponential(2)})`);
}
writeFileSync(join(OUT, 'cam-data.json'), camData);
console.log(`wrote test/fixtures/wb-pose-probe/cam-data.json (sha1 ${sha1(camData)})`);
ws.close();
cleanup();
process.exit(0);
