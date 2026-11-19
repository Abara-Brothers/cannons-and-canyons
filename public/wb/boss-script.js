// The World Boss boss script (spec 5.8; Plan C task C9, rulings C9-F1..F11,
// RL-6, RL-7, RL-40).
//
// The boss's pose as a pure function of time and the fight's own records:
// where it stands, how high it is, which way it faces, what it is doing,
// its size, whether it is burrowed, and the frame of every part that moves on
// its own. The server tests every shell against these poses and every client
// draws them, so the art and the hit test can never drift (spec 5.8): the
// pose code is MOVED here out of the approved preview modules (Plan P's P2
// checkpoint, .superpowers/sdd3/wb-preview/.qa/p0/ckpt/P2/shared/), every
// number kept as the module has it, never retyped. test/wb_script.mjs holds
// it to the modules' own poses, recorded by tools/worldboss/pose-probe.mjs.
//
// It must never read a clock, draw a random number or touch the DOM: two
// scripts given the same records answer the same pose at the same moment,
// on the server and on every phone. Browser-safe (house rule 6): no Node
// builtins, no bare imports.
//
// ---- The interface (Plan S pins it under "Consumed from Plan C's C9") --------------------------
//   createScript({bossId, seed, openAt}, records = null) -> Script
//       records, a snap's FightRecords, are loaded at once (in time order).
//   applyRecord(script, rec), rec one of {kind: 'phase', phase, at},
//       {kind: 'size', size, at}, {kind: 'atk', a} (an AttackRecord; a second
//       record with the same id replaces the first, R8), {kind: 'mega', at},
//       {kind: 'end', end: {kind, at}}, {kind: 'stage', stage, at} (ruling
//       C10-N13 A1: the boss's damage stage, stageOf of its health, written
//       by the fight whenever its health changes the stage). script.records.gen
//       counts every record that changes where the boss or a part will be:
//       every phase, size, mega, end and stage record and every attack whose
//       weapon is in MOVES (ruling RL-7, the server's own rule).
//   poseAt(script, tMs) -> {x01, y01, r01, facing, act, phase, size, mega,
//       plane, hidden, parts: {[part]: {x01, y01, rot, scale}}, key, stage,
//       bones: {[boneId]: {m, w} | null}, cam: {ox, oy, D, mn, kz}, clip}
//   poseOfArt(bossId, art, size, stage) -> poseAt's answer for an art pose
//       (poseAt is artPoseAt then this; tools/worldboss/hitshapes.mjs draws
//       each pose at every damage stage it can be seen at, ruling C10-N13 A1)
//   weakSpotAt(script, tMs) -> {x01, y01, r01, exposed}
//   artPoseAt(script, tMs) -> the module-shaped pose (ruling C9-F3), below
//   reach(bossId, phase, size, mega) -> {x0, x1}
//   stageOf(bossId, hp) -> the boss module's own damage stage of a health
//       ratio (each module's stageOf, its comparators and numbering exact)
//   MOVES, PARTS, BONES
// Positions are frame fractions of the approved frame: the server converts
// with x = WB_FX + x01 x WB_FW, y = y01 x WB_H, r = r01 x WB_H.
//
// ---- The pose (rulings C9-F1, C9-F4, C9-F5) ---------------------------------------------------
// The boss stands at the WORLD scale, always: one tank height U = min(0.08 h,
// 0.0368 w) of the approved frame (441.6 units), the body 4.0 / 4.6 / 5.2
// tank heights at S / M / L and 8.0 in the mega form. The approved views ease
// their camera out (Cratermaw p2 and p3 EASE_OUT 0.81, the mega view's
// megaFit); that ease belongs to the fight camera (spec 6.3), never to the
// script: a view's heights in pixels are carried in tank heights of that
// view.
//   x01, y01  the body centre: Cratermaw's rig's body point (0, -50, 0) as
//             drawn, the idle and move bob included; the Scorpion's body
//             frame's origin (the chassis centre) as drawn; the Hydra's
//             collar (the rig's R.C, the rise's end where the necks join:
//             half the hydra's height above its roof when coiled, at the
//             head of the body on the cable run); Stormwing's hip, its body
//             frame's origin (the rig's Mb3: 50 + alt frame units above its
//             ground point, the bob included), as drawn; the Warden's hips'
//             (0, -50, 0), half way up its standing height (the waddle's sway
//             and the slam's squash in it), as drawn.
//   r01       half the body height over the frame height: heightPx / 2 / h.
//   facing    1 or -1: the side of the boss nearest the viewer (the rig's
//             near flank; the Scorpion's +z, its left, gives 1), which flips
//             as a turn passes the front view; the Hydra's the side its yaw
//             turns it to (poseS's face: -1 for a yaw below 0); Stormwing's
//             +z flank (its left) gives 1, the flank its chest turbine (the
//             weak spot) shows on; the Warden's the side it faces (its face
//             above 0: the module's own switch of its leading arms, mw < 0.5).
//   plane     'behind' while the art draws the boss behind the play terrain
//             (the Scorpion on the cave's wall and roof, its s.back), else
//             'play'. Hit where it is drawn: the parts are as projected.
//   hidden    burrowed: fully under the ground (burrow 1), drawn as nothing
//             but the burrowing mound, and never hit. The Scorpion and the
//             Hydra never are (the Hydra is always on the play plane).
//   key       the hit volumes' pose key (C10): 'mega-' in the mega form,
//             then 'burrow' while sunk at all, else the act, then '-r' or
//             '-l' for facing; the volumes of each key are fitted in it. The
//             Scorpion's key names its surface before the act: 'wall-'
//             while its root's up is more than 60 degrees from the world's,
//             'roof-' from 120 degrees (pointing down), as it is seen from
//             the side or from its back there; none on the floor or in the
//             air ('fly'). The Hydra's (whose act the approved views keep
//             'idle' throughout) names its shape before the act: 'cable-'
//             while its body is on the cable run (blend 0.5 or more),
//             'swarm-' while its heads fly; the Overlord's is 'mega-' alone.
//             Stormwing's is its act ('fly' all the sky raid long). The
//             Warden's views pose it with weights, never an act: its act is
//             read from them as its module's actPose names them (an attack's
//             weights 'attack'; the halo's spread, the raised arms and the
//             Titan's reach 'special'; a walk or a turn 'move'; the levitation
//             'fly'; else 'idle'), and its key is that act ('mega-' before it
//             in the Titan).
//   stage     the damage stage the latest stage record names (none yet: the
//             stage of a full bar), in the boss module's own numbering.
//   bones, cam, clip  the hit volumes' frames (ruling C10-N13, which
//             supersedes the parts below as what places a hit; parts stay).
//             BONES[boss][part][boneId] = {kind: 'solid' | 'plate', forms:
//             'all' | 'base' | 'mega'}: each bone is one rigid (or, where the
//             art stretches it, stretched) piece of one part, its id <part>
//             or <part>_<piece>. bones[boneId] is null exactly when the module
//             draws nothing of that bone at that moment, else {m, w}: m 12
//             numbers, a row-major 3 x 4 matrix from the bone's local frame
//             (world units at w = 1; whole world units in
//             public/wb/hit-volumes.js) to (X, Y, Z): X and Y the offset on
//             screen in world units at w = 1, Z the depth (toward the viewer)
//             in world units; w the perspective factor where the module draws
//             the whole bone with one, else null, and then the boss's camera
//             gives it point by point, w = D / max(mn D, D - kz Z). A point of
//             the bone lands at (WB_FX + ox + X w, oy + Y w) (shot-state.js
//             placeSpheres). cam = {ox, oy: the projection centre in world
//             units of the frame (x from WB_FX), D, mn, kz}; D and mn are null
//             where no bone needs them. clip is the y01 of the flat line the
//             module clips the boss at (Cratermaw sinking: its ground line,
//             while 0 < burrow < 1), else null: below it nothing is hit
//             (shot-state.js hitBoss) or splashed (score.js). The frames are
//             built part by part, when first asked for (ruling C10-N19 (2)):
//             pose.boneFrames(part), a hidden function, answers that part's
//             bones in BONES order, built once per pose (an unknown part throws
//             a RangeError); pose.bones, an accessor, builds every part's the
//             first time it is read; a pose's bones set by hand win. What each
//             bone holds is the module's bone pass's (s.qaBone, in its own
//             comment); here the cameras and the bones in brief (k or K the
//             world units a design or frame unit):
//               Cratermaw: cam the view's projection centre with the bob, D =
//                 FOC 1100 design units, mn 0.22, kz 1 / k. body (w null; m
//                 the view's V.M and V.c0 scaled by k), the mega form's
//                 body_crown and body_dish; per arm (armR the rig's sgn +1)
//                 boom, boomram (stretched), stick, stickram, bucket, pinS,
//                 pinE, pinB (w the piece's p), the mega sleeve (w its p) and
//                 jaws (w null).
//               The Scorpion: cam its world camera on the ground at the
//                 frame's middle, D 16 boss units, mn 0.6 / 16, kz 1 / k; w
//                 null. body and its plates 0-2 (each null where the damage
//                 takes it) and the torn half, the two tails' seg0-4 and
//                 telson, per claw arm1, arm2, hand, fingerF and fingerM. The
//                 legs are never hit.
//               The Hydra: cam its pose's own camera pj at the size drawn, D =
//                 EYE x K, mn 0.2, kz 1; w null. body_collar, the coil's 42
//                 stretched tubes, the Overlord's halo and six braided heads;
//                 per head its skull, jaw and neck n0-n3 (the 0.42 stump while
//                 it flies), and headR_finBroken from stage 2.
//               Stormwing: cam bossCam's, D 520 (or s.camD), mn 0.12, kz 1 /
//                 K; w null, m = K (C.R Fb), Fb the rig's frame scaled by
//                 1 / K0 (swFrames). body_hull, neck0-3, head, jaw, the throat
//                 and the tail fin (plates), tail0-5, per leg thigh, shin, foot
//                 and toes, barrel0-4, the bay doors and the mega pods; per
//                 wing upper, fore, the mega wingx, vane0-4 (plates), nacelle.
//               The Warden: cam figPt's, ox its x, oy its ground, D = F3 440
//                 design units, mn 0.25, kz 1 / k (k = H / 100); w null, m = k
//                 (CAM0 Fb), Fb the rig's frame of the piece scaled by 1 / k,
//                 a limb shaft's y by its length over its rest length
//                 (wdFrames), drawn at the stage's hp (HP_OF). body: hips,
//                 tabard, torso, chest, head, fin0 / fin0broken, the crest's
//                 spike0 and spike4, halo (its spin in the frame; solid: 5.2
//                 design units thick, never edge-on), haloCore (the gold ring
//                 and the disc), haloGap3 / haloGap4 (the segments and rays
//                 stage 3 / 4 breaks), per pauldron its own frame and its base,
//                 chip and spike, per leg thigh, shin, knee and foot, the
//                 Titan's ML / MR upper, elbow, fore and hand, ring and
//                 tier0-5; arm1-arm4 (the rig's UL, UR, LL, LR) upper, elbow,
//                 fore, the upper arms' handFist / handOpen, the lower arms'
//                 hand, stump (broken off at stage 4) and the mega chakram.
//   parts    one frame per part (PARTS), the C9/C10 contract C10's qaPart
//             inverts: origin = the part's joint projected as drawn (x01,
//             y01); rot = the canvas angle (y down, atan2(dy, dx)) of the
//             part's bone projected as drawn; scale = the perspective factor
//             of the frame the rig draws the part in. The circles C10 fits
//             are in world units in that frame (shot-state.js placeCircles).
//               Cratermaw (p = FOC / max(0.22 FOC, FOC - D)) body: joint
//                 (0, -50, 0), bone to (0, -100, 0) (up the body); armR /
//                 armL (the rig's arm sgn +1 / -1, +z being the flank
//                 toward the viewer when it faces right): joint the
//                 shoulder, bone shoulder -> wrist, the arm frame drawArm
//                 draws the boom and stick in.
//               The Scorpion (its camera's f = D / max(0.6, D - vz) at the
//                 joint) body: joint the body frame's origin, bone along its
//                 forward axis (one unit); tail: joint the tail's root (its
//                 first segment's origin), bone to the stinger's point (the
//                 first tail: the mega form's second has no part of its
//                 own); clawL / clawR (the rig's claw sd 0 / 1, on its +z
//                 left / -z right): joint the shoulder, bone to the fixed
//                 finger's tip.
//               The Hydra (its camera's perspective s at the joint, pj)
//                 body: joint the collar, bone up the world's vertical (the
//                 collar ring's own up); headL / headM / headR (the rig's
//                 heads 0 / 1 / 2, x -33 / 0 / +33 before the yaw; the
//                 Overlord's 3 / 4 / 5, its own magenta-spined three, the six
//                 braided necks' heads having no part of their own): joint
//                 the head's origin (xf.o), on its neck or flying, bone one
//                 head unit along its forward axis.
//               Stormwing (its camera's perspective factor p at the joint,
//                 times the pose's own depth scale s.scale, the sky raid's
//                 0.78-1, which draws it smaller on the loop's far pass; the
//                 size and the mega form's twice size S are the volumes')
//                 body: joint the hip, bone up the body frame's own -y (one
//                 frame unit); wingL / wingR (the rig's wing sgn +1 / -1, its
//                 +z left / -z right; the mega form's outer sections and
//                 sleeves ride in them): joint the shoulder (wingPlane's S3),
//                 bone shoulder -> wrist (Wr3). Where a wing points along the
//                 view (the sky raid's turns through its front and back) its
//                 bone's projection is short and its rot swings fast.
//               The Warden (figPt's perspective factor at the joint, its own
//                 per figure) body: joint the hips' (0, -50, 0), bone up to
//                 (0, -100, 0); arm1 / arm2 / arm3 / arm4 (the rig's UL, UR,
//                 LL, LR: upper and lower, on its -x / +x side): joint the
//                 shoulder, bone shoulder -> hand. The Titan's middle pair
//                 (its great relic arms, ML and MR) has no part of its own:
//                 it rides in the body's volumes (ruling C9-F4's four arms).
// artPoseAt gives the pose the module draws, in its own field names.
// Cratermaw: x01 / groundY01 for the ground point (frame fractions) and alt
// in tank heights; the drawing side adds x = x01 w, groundY = groundY01 h,
// u, alt x u, hp (the fight's health) and reduced. The Scorpion: root, its
// root frame {o, F, U} now, and rootAt(t), its root path as a pure function
// of the animation clock (its gait plants the feet from it; it holds still
// after the end; it answers from the records read so far, and the gait
// looks up to about 0.5 s ahead, so a record arriving can re-aim a foot
// already in the air: the legs are drawn only, never a part or hit), in
// boss units (BK = 4.0 / 2.6 tank heights) of the world
// camera, whose origin is the ground at the frame's middle; the mega form is
// drawn at size S twice over (drawMega), so its size is 'S' (poseAt keeps
// the fight's); the drawing side adds cam (its own camera on that origin),
// u, hp and reduced. The Hydra: poseS's own shape, t, x01 / groundY01 (the
// ground point), face, yaw, act, phase, size (none in the mega form) and
// pose, the scene's body pose P at the world frame (12,000 x 5,520 px, size
// M's scale or the Overlord's; its art below); the drawing side passes it to
// draw / drawMega as s.pose with x, groundY, u and size (the module's
// pass-through scales it there) and sets pose.hp and pose.reduced on a copy
// (s.game: the module's gameS does all of it). Stormwing: its
// views' draw state s, x01 / groundY01 for the ground point, alt in hover
// units (as the module has it), vx in tank heights a second, the Broadside
// barrels aimed at the world frame (below); the drawing side adds x = x01 w,
// groundY = groundY01 h, vx x u, u, hp and reduced. The Warden: its views'
// draw state s (sceneS, titanS), x01 / groundY01 for the ground point
// (groundY01 a fraction of the craned arena's height, as its temple camera
// frames it), alt in tank heights, its pose weights, t the fight's clock; the
// drawing side adds x = x01 w, groundY = groundY01 h, alt x u, u, hp and reduced.
// C10's pixel test draws them.
//
// ---- The choreography (ruling C9-F2) ----------------------------------------------------------
// The approved views are fixed-time demo loops; the fight has records. The
// record wins: each weapon's art beat is time-scaled into [t0, impactAt] (its
// recovery after impactAt plays at the art's own speed); between records the
// view's idle, move and turn beats play on their own time (the view's loop
// with every attack beat held as a stand, so the boss trundles, turns and
// waits as approved); nothing is anticipated, and a pose already shown never
// changes before a record's t0. A record whose beat would start while the
// body is still in another beat or a phase transition starts when that ends,
// so its impact still lands on impactAt. Attacks thrown from where the boss
// stands (Regolith Spit, the Orbital Drill) play their arm beat over whatever
// the body is doing and never move the body; only the arms move, and since
// they turn the arms' frames they are in MOVES (ruling C9-F10): each counts a
// pose generation, so the server re-tests its shells against the arms. A
// phase change neither waits for nor cuts such a beat: it plays on over the
// transition to its end (the framework's lastOverlay). One thrown during the
// transition plays its beat over it (ruling C9-F11: a move does not make the
// arms busy; the server starts none in its own 2 s, but the move starts when
// the body is free, so a body beat can hold it past the server's); one
// thrown while a body beat has the arms (an Undermine's burrow among them)
// is not shown.
// A cancelled attack (R17: the merge cancels every attack landing more than
// 2 s out, the end every attack still to land) does no damage and changes
// no pose: its record carries no moment of its own, so the beat it cancels
// plays on to its end as laid from t0, harmless (an Undermine stays
// burrowed and surfaces where it was going), and a pose already shown is
// never rewritten. The merge's own record still takes the boss whatever it
// is doing, and the end still freezes it (an escape may find it burrowed).
// The cancel still counts a pose generation when its weapon is in MOVES
// (RL-7, the server's own rule); that re-test finds the same poses.
//   Phase change: a 2 s transition move (spec 3.0: "the boss's own
//   transition move") to the new view's starting stance, then its loop.
//   The entrance: the boss stands at phase 1's stance until the clock starts.
//   The merge: the mega form's stance for MERGE_MS (the fusion cinema draws
//   those 6 s itself), then the mega view's loop. The mega form stays on the
//   centre stage and never flies or burrows (spec 3.0): a Moon Slam or an
//   Undermine it draws from its phase's weapons lands with the body standing.
//   The end: the pose freezes at end.at; the finale or escape cinema takes
//   over.
// The animation clock t (the art's s.t) is seconds since the fight's clock
// started (openAt + ENTRANCE_MS).
//
// The Scorpion (C9b): its loops are its views' (phase 1 turning on the home
// spot, phase 2's 18 s wall crawl, the mega form turning), each weapon beat
// held as a stand (its act idle) unless a record comes; phase 3's loop is
// the Ceiling Drop's from a landing: the recovery with the plate open, the
// climb to the crown, then it hangs on until a Ceiling Drop's record lays
// the hang over its circle and the fall. Its Shard Volley, Stinger Laser,
// Twin Stinger Beams and Claw Mortar are thrown from where it is, moving the
// tail or the claws only (in MOVES, ruling C9-F10), over a phase change's
// move too (C9-F11), as Cratermaw's are. A Ceiling Drop is the one body
// beat: the time-scaling squeezes the way to the hang, never the approved
// fall (0.5 s) unless the whole is under 1.5 s. The art drops once a 12 s
// loop, hanging from 8.6 s; the server's phase 3 starts one every 3.6-5.2 s
// (its attackInterval at HARD) with 1.5 s of warning, so a drop finds it on
// the floor or the climb, and its way to the hang and the hang's last second
// play in 0.8-1.0 s, at about 3 to 9 times the art's speed (the hang itself
// 0.1-0.3 s; test 10's cadence case): the record wins (C9-F2).
//
// What the approved art does not show is derived and marked DERIVED below:
// the mirrored (rightward) Drill Charge, the Crown Grinder (no approved
// choreography: the Drill Charge at mega size, which also serves the mega
// form's own Drill Charges, spec 3.0), and the mega form's walk back to its
// stance after one. The Scorpion's: a Ceiling Drop's circle away from the
// home spot (its hang along the roof, its way there along the cave, the
// landing and the loop after it there), its phase changes off the floor
// (it lets go and falls), and its thrown attacks over a walk, a turn, a
// phase change's transition (a fall from the wall or the roof too) or the
// mega form (a Shard Volley whips the tail whichever way it faces; a
// Stinger Laser aims both of TWINSTING's tails), and phase 3's Stinger
// Laser (the reach rule's, for a far lane: spec 3.0 "from the roof, where
// it hangs"), which aims from wherever the loop has it, on the floor too,
// at its line held to the frame's floor (a far lane's line beyond the
// frame: at the frame's edge), and at nothing while a Ceiling Drop or
// its recovery plays (its own moment's drop for the near lanes, or the
// last one's): a thrown attack never moves the body. These go to the
// owner at G1.
//
// The Neon Hydra (C9c): its loops are its views' (phase 1 coiled on the
// spire, phase 2's 12 s cable run out and back, phase 3's heads flying round
// the tower, the Overlord swaying), each attack beat held as a stand. Every
// attack is thrown from where its heads are and moves the heads only (the
// side heads' darts and missiles, the middle head's EMP charge, the eight
// side heads' Laser Grid), never carrying the body anywhere; phase 1's darts
// also turn the whole upper body toward their side, and the Laser Grid
// settles the Overlord's sway. All four turn a head's part frame, so all
// four are in MOVES. They play over the body as Regolith Spit does, over a
// phase change's move too (ruling C9-F11). Its bobs
// and breathing run on the fight's clock, through the views' loop wraps (the
// approved demo loops restart them); the Overlord's breathing crown on the
// time since its loop began. The Overlord throws its phase's weapons too
// (spec 3.0: 60% of its draws once merged, attacks.js draw()), with its own
// three magenta-spined heads (3, 4, 5: the parts headL, headM, headR).
// A Laser Grid that comes while the last one settles (the server's own
// cadence: a mega form has 15 or more players, so the next starts 3.1-3.24 s
// after the last, and the beat runs 3.6 s) takes over from it there: the
// last one's sweep has ended, and the new one ramps its heads' charge and
// the sway's settling from where the last one has them, so nothing snaps
// and its beams fire from charged heads.
// DERIVED: phase 1's darts at strips on both sides (both side heads fire,
// no turn) or at several on one; phase 2's darts from the near head as the
// run faces (the art fires the left one facing right); the missiles from
// each side head with a circle on its side (the art's volley of two
// whatever the count); the Overlord's phase weapons: its darts from heads 3
// and 5, each at the first strip on its side, lunging and aimed as phase
// 1's (applyAim with its rig and camera; the salvo's timing as phase 2's,
// no turn), its missiles opening the jaws of 3 and 5 by side and pitching
// them to the art's launch pitch (-0.35), its EMP Pulse charging head 4 and
// pitching it 0.2 up (the art's middle head, on its neck, no thrusters);
// the Laser Grid's take-over above; and the phase changes: an eased blend of
// the two views' poses with their cables; off the cable it runs back along
// it to the spire and climbs down onto the coil; into phase 3 its heads
// settle on their necks, blast off them where they stand at 1.2 s and fly to
// the swarm's start by 2 s, and a Glitch Missiles or EMP Pulse beat thrown
// in that move (C9-F11) opens the jaws and charges the heads on their necks
// and eases its pitch in over their flight from the blast-off.
//
// Stormwing (C9d): its loops are its views' (phase 1 hovering over the
// citadel and turning to face each side, phase 2's 12 s sky raid round the
// arena, phase 3 landing on the citadel each 12 s and turning, the mega form
// hovering over the stage and turning), each attack beat held as a stand. Its
// Broadside (phase 1, and the mega form's) and its Railstorm (the mega form's)
// are facing beats: it turns to face its fan or its first circle and plays the
// art's beat for that side, then picks its loop up where that beat ends. Its
// Carpet Bomb flies a run on the sky raid's loop: the art's run shifted along
// the loop to its strip, the loop's clock time-scaled from where the boss is
// to the run's first impact on impactAt. The art bombs once a 12 s loop; the
// server's phase 2 starts one every 3.5-5.0 s (its attackInterval at EXTREME)
// with 1.5 s of warning, so the loop is played anywhere from standing still to
// 8 times its speed to reach each run, most runs at 4.5-7.5 times (measured
// with the server's sides alternating; test 10's cadence case): the record
// wins (C9-F2). Chain Lightning throws its head up wherever it is. The
// Broadside barrels are the module's own aim (P1.setup), solved at the world
// frame from the boss at its world scale and its size (C9-F1: the views'
// eased camera aims them from a smaller boss), at the fire moment's pose.
// DERIVED: a Broadside or a Railstorm at the side it does not face, or from
// mid-turn (a turn at the views' own rate for the angle left, its swing
// blended in); at two targets, the fan on the side it faces (else the first);
// at a far lane, its aim there; a Carpet Bomb at any strip (the run's shift
// along the loop, the loop played fast to it; with several strips, a run over
// the first); the sky raid's substitute Broadside (a far lane's, spec 3.0)
// thrown over the flight, its act the flight's, aimed from the fire moment's
// pose as the plan has it when the record is read, never past straight up or
// down; the mega form's Broadside (phase 1's beat over its stance, laid where
// its Railstorm for that side is), its Carpet Bomb (the bay opens over its
// stance: it never flies, spec 3.0) and its Chain Lightning; Chain Lightning
// over a turn or the lift; and the phase changes: an eased blend into the
// sky raid's start (its left end, going right) or the Storm Crown's (hovering
// over the citadel), the wing beat's pace carried from hovering to flight,
// with a thrown beat (the sky raid's substitute Broadside, Chain Lightning)
// over it when one is thrown in the move (ruling C9-F11); a facing beat or a
// Carpet Bomb run still takes the body and the thrown beats with it.
//
// The Eclipse Warden (C9e): its loops are its views' (phase 1 walking the
// dais between its two spots and turning to face each flank, phase 2's
// figure-eight swinging toward the camera and away, Totality's smaller loop
// with its arms raised, the Titan swaying on its tiers), each attack beat held
// as a stand. Every attack is an overlay: its weights (and the face it holds)
// are read from its view's own choreography at the beat's art time,
// time-scaled into [t0, impactAt], while the loop plays on under it, as the
// approved views play their walks and turns over their beats' edges; so no
// attack carries the body along its path. The Sunfire Orbs and the Black Sun
// turn it to face their side and back (below); the Temple Stomp, the Corona
// Flare and the Sun Chakrams face nowhere (both flanks); the Shadow Meteors
// play no beat. The Titan throws its phase's weapons too (spec 3.0). An
// attack thrown in a phase change's move plays its beat over the move (ruling
// C9-F11: a move does not make the limbs busy), and a beat's glow rides over
// the pose under it.
// DERIVED: the Sunfire Orbs at the side it does not face (the art throws each
// volley at the side it faces): it turns first at phase 1's own turn rate,
// its head leading, and turns back after the beat; at several targets, at the
// side it faces; a Temple Stomp or Sunfire Orbs over a walk or a turn; a Black
// Sun at the right flank (the art's turn, to the right); the Titan's Sunfire
// Orbs (the Black Sun's beat, no Black Sun forming), Corona Flare (its arms'
// reach for the halo's spread) and Temple Stomp; the Sun Chakrams (no approved
// choreography: its arms flare out as the fusion's reveal flares them); and
// the phase changes: an eased blend into the next view's loop start (the
// levitation lifting it off the dais). These go to the owner at G1.
//
// ---- Bosses moved ----------------------------------------------------------------------------
// All five: Cratermaw (C9a), the Crystal Scorpion (C9b), the Neon Hydra (C9c),
// Stormwing (C9d) and the Eclipse Warden (C9e), each from its module's P2
// checkpoint (ruling C9-F6).

import { WB_FX, WB_FW, WB_H, ENTRANCE_MS, TRANSITION_MS, MERGE_MS, BOSSES } from './wb-const.js';
import { groundY01 } from './arena-ground.js';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- MOVES, PARTS, reach --------------------------------------------------------------------
// Every attack that moves the boss or a part of it (spec 5.8; RL-40's
// minimum, and every thrown beat that turns or moves a part's frame, ruling
// C9-F10: the server re-tests its shells against the parts as they move).
// Cratermaw's art adds two (C9f; test 4 measures each): its Regolith Spit
// scoops and spits with its arms and its Orbital Drill charges them, both
// thrown from where it stands. The Scorpion's adds four (C9f): its Shard
// Volley whips its tail, its Stinger Laser and Twin Stinger Beams aim its
// tails, its Claw Mortar raises its claws; its Ceiling Drop is in the
// minimum. The Hydra's art
// adds three (C9c): its Neon Darts turn its whole upper body toward their
// side in phase 1 (the coil twists, the collar and the heads swing round) and
// lunge a head; the Laser Grid settles the Overlord's slow sway; its Glitch
// Missiles pitch the side heads up to launch (their part frames turn on
// screen by 1.8 to 2.7 rad, measured; test 4 holds each Hydra weapon to the
// measure). Its EMP
// Pulse (the minimum) pitches the middle head. Stormwing's art adds three
// (C9d; test 4 measures each): its Broadside turns it to face its fan and
// pitches it to fire (the act's own pitch), its Railstorm turns the mega form
// to face its first circle, and its Chain Lightning throws its head up with
// the wings flared (the act special): each turns the body's or the wings'
// frames. Its Carpet Bomb (the minimum) flies the run. The Warden's art adds
// five (C9e; test 4 measures each): its Sunfire Orbs charge and throw the arms
// (turning it to face their side where it faces away), its Temple Stomp lifts a
// leg and slams the body down, its Corona Flare spreads the arms, the Titan's
// Black Sun turns it to the flank and launches, its Sun Chakrams flare the arms.
// Its Shadow Meteors move nothing (the arms stay raised in Totality's stance).
export const MOVES = Object.freeze({
  drill_charge: true, moon_slam: true, undermine: true, crown_grinder: true,
  ceiling_drop: true, emp_pulse: true, carpet_bomb: true,
  regolith_spit: true, orbital_drill: true,
  shard_volley: true, stinger_laser: true, twin_stinger_beams: true, claw_mortar: true,
  neon_darts: true, laser_grid: true, glitch_missiles: true,
  broadside: true, chain_lightning: true, railstorm: true,
  sunfire_orbs: true, temple_stomp: true, corona_flare: true, black_sun: true, sun_chakrams: true,
});

// The parts that move on their own (spec 5.8; ruling C9-F4), each boss's placed
// below.
export const PARTS = deepFreeze({
  cratermaw: ['body', 'armR', 'armL'],
  scorpion: ['body', 'tail', 'clawL', 'clawR'],
  hydra: ['body', 'headL', 'headM', 'headR'],
  stormwing: ['body', 'wingL', 'wingR'],
  warden: ['body', 'arm1', 'arm2', 'arm3', 'arm4'],
});

// The bones (ruling C10-N13 1.1): BONES[boss][part][boneId], parts in PARTS
// order, bones in the order the hit volumes visit them. A boss joins as its
// port lands (C10b-e); until then its poses have no bones and HIT has no
// entry for it.
const ALL = { kind: 'solid', forms: 'all' }, BASE = { kind: 'solid', forms: 'base' }, MEGA = { kind: 'solid', forms: 'mega' };
const armBones = (p) => ({
  [p + '_boom']: ALL, [p + '_boomram']: ALL, [p + '_stick']: ALL, [p + '_stickram']: ALL, [p + '_bucket']: ALL,
  [p + '_pinS']: ALL, [p + '_pinE']: ALL, [p + '_pinB']: BASE, [p + '_sleeve']: MEGA, [p + '_jaws']: MEGA,
});
const clawBones = (p) => ({ [p + '_arm1']: ALL, [p + '_arm2']: ALL, [p + '_hand']: ALL, [p + '_fingerF']: ALL, [p + '_fingerM']: ALL });
const tailBones = (p, b) => ({ [p + 'seg0']: b, [p + 'seg1']: b, [p + 'seg2']: b, [p + 'seg3']: b, [p + 'seg4']: b, [p + 'telson']: b });
// the Hydra's: a head's skull, its jaw and its neck in four pieces (n0 at the collar, n3 the socket's,
// the stump while the head flies); the coil's 42 stretched pieces (tube00 at the tail tip)
const hydraHead = (p, b) => ({ [p + 'skull']: b, [p + 'jaw']: b, [p + 'n0']: b, [p + 'n1']: b, [p + 'n2']: b, [p + 'n3']: b });
const hydraTubes = () => Object.fromEntries(Array.from({ length: 42 }, (_, j) => ['body_tube' + String(j).padStart(2, '0'), ALL]));
// Stormwing's: a leg's four pieces; a wing's two arm bones, the mega form's outer section, its five jet
// vanes (plates) and its elbow nacelle
const PLATE = { kind: 'plate', forms: 'all' };
const swLeg = (p) => ({ [p + 'thigh']: ALL, [p + 'shin']: ALL, [p + 'foot']: ALL, [p + 'toes']: ALL });
const swRun = (p, n, b) => Object.fromEntries(Array.from({ length: n }, (_, i) => [p + i, b]));
const swWing = (p) => ({ [p + '_upper']: ALL, [p + '_fore']: ALL, [p + '_wingx']: MEGA, ...swRun(p + '_vane', 5, PLATE), [p + '_nacelle']: ALL });
// the Warden's: a pauldron (its own frame; the base form's plate, chipped plate and spike, each null where the stage
// breaks it), a leg, the Titan's middle arm (the great relic arm) and an arm of its own four (the upper arms' fist and
// open hand, the lower arms' hand, the stump it breaks to at stage 4 and the mega form's chakram)
const wdPauld = (p) => ({ [p]: ALL, [p + 'base']: BASE, [p + 'chip']: BASE, [p + 'spike']: BASE });
const wdLeg = (x) => ({ ['body_thigh' + x]: ALL, ['body_shin' + x]: ALL, ['body_knee' + x]: ALL, ['body_foot' + x]: ALL });
const wdRelicArm = (p) => ({ [p + 'upper']: MEGA, [p + 'elbow']: MEGA, [p + 'fore']: MEGA, [p + 'hand']: MEGA });
const wdArm = (p, upper) => ({
  [p + '_upper']: ALL, [p + '_elbow']: ALL, [p + '_fore']: ALL,
  ...(upper ? { [p + '_handFist']: ALL, [p + '_handOpen']: ALL } : { [p + '_hand']: ALL, [p + '_stump']: ALL, [p + '_chakram']: MEGA }),
});
export const BONES = deepFreeze({
  cratermaw: { body: { body: ALL, body_crown: MEGA, body_dish: MEGA }, armR: armBones('armR'), armL: armBones('armL') },
  scorpion: {
    body: { body: ALL, body_plate0: ALL, body_plate1: ALL, body_plate2: ALL, body_plate2half: BASE },
    tail: { ...tailBones('tail_', ALL), ...tailBones('tail_2', MEGA) },
    clawL: clawBones('clawL'), clawR: clawBones('clawR'),
  },
  hydra: {
    body: { body_collar: ALL, ...hydraTubes(), body_halo: MEGA, ...Object.assign({}, ...[0, 1, 2, 6, 7, 8].map((i) => hydraHead('body_h' + i, MEGA))) },
    headL: hydraHead('headL_', ALL), headM: hydraHead('headM_', ALL), headR: { ...hydraHead('headR_', ALL), headR_finBroken: BASE },
  },
  stormwing: {
    body: {
      body_hull: ALL, ...swRun('body_neck', 4, ALL), body_head: ALL, body_jaw: ALL, body_throat: PLATE, ...swRun('body_tail', 6, ALL), body_tailFin: PLATE,
      ...swLeg('body_legL'), ...swLeg('body_legR'),
      ...swRun('body_barrel', 5, ALL), body_bayDoorL: ALL, body_bayDoorR: ALL, body_podL: MEGA, body_podR: MEGA,
    },
    wingL: swWing('wingL'), wingR: swWing('wingR'),
  },
  warden: {
    body: {
      body_hips: ALL, body_tabard: ALL, body_torso: ALL, body_chest: ALL, body_head: ALL, body_fin0: ALL, body_fin0broken: ALL, body_spike0: BASE, body_spike4: BASE,
      body_halo: ALL, body_haloCore: ALL, body_haloGap3: ALL, body_haloGap4: ALL, ...wdPauld('body_pauldL'), ...wdPauld('body_pauldR'), ...wdLeg('L'), ...wdLeg('R'),
      ...wdRelicArm('body_ML'), ...wdRelicArm('body_MR'), body_ring: MEGA, ...swRun('body_tier', 6, MEGA),
    },
    arm1: wdArm('arm1', true), arm2: wdArm('arm2', true), arm3: wdArm('arm3', false), arm4: wdArm('arm4', false),
  },
});

// The damage stage of a health ratio, each boss module's own stageOf
// (boss-cratermaw.js :634, boss-scorpion.js :746, boss-hydra.js :761,
// boss-stormwing.js :910, boss-warden.js :624), comparators and numbering
// exact (ruling C10-N13 A1): the fight writes a stage record whenever its
// health changes this, and the module draws its damage from the same rule.
const STAGE_OF = {
  cratermaw: (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3),
  scorpion: (hp) => { hp = hp == null || !isFinite(hp) ? 1 : +hp; return hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3; },
  hydra: (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3),
  stormwing: (hp) => (hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3),
  warden: (hp) => (hp > 0.66 ? 1 : hp > 0.33 ? 2 : hp >= 0.1 ? 3 : 4),
};
// the stages each boss counts (a stage record names one of them)
const STAGES = { cratermaw: [0, 1, 2, 3], scorpion: [0, 1, 2, 3], hydra: [0, 1, 2, 3], stormwing: [0, 1, 2, 3], warden: [1, 2, 3, 4] };
export function stageOf(bossId, hp) {
  const f = STAGE_OF[bossId];
  if (!f) throw new RangeError(`boss-script stageOf: unknown boss ${String(bossId)}`);
  return f(hp);
}

// The stretch of the approved frame each boss's body uses in each phase, size
// and the mega form: [x0, x1] moved from Plan P's measured wb-cam-data.json
// (P2, sha1 906bb5832a52138870733770ff8005254b408b29; its committed copy is
// test/fixtures/wb-pose-probe/cam-data.json, ruling RL-6). The camera frames
// it (spec 6.3); a box outside [0, 1] is approved (ruling P2-1).
const REACH = deepFreeze({
  cratermaw: { p1: { S: [0.1361, 0.7644], M: [0.1064, 0.7941], L: [0.0778, 0.8227] }, p2: { S: [0.2185, 0.7861], M: [0.1967, 0.8101], L: [0.1739, 0.833] }, p3: { S: [0.0446, 0.9554], M: [0.0308, 0.9692], L: [0.016, 0.984] }, mega: [0.3203, 0.7506] },
  scorpion: { p1: { S: [0.3466, 0.6534], M: [0.3226, 0.6774], L: [0.2986, 0.7014] }, p2: { S: [0.0171, 0.9497], M: [0.0034, 0.9577], L: [-0.0092, 0.9669] }, p3: { S: [0.0183, 0.7552], M: [0.0045, 0.7918], L: [-0.0092, 0.8296] }, mega: [0.2288, 0.7701] },
  hydra: { p1: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, p2: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, p3: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, mega: [-0.0138, 1.0138] },
  stormwing: { p1: { S: [0.3318, 0.6705], M: [0.31, 0.6911], L: [0.2883, 0.7129] }, p2: { S: [-0.0287, 1.0435], M: [-0.039, 1.0515], L: [-0.0481, 1.0595] }, p3: { S: [0.3741, 0.6351], M: [0.3558, 0.6557], L: [0.3375, 0.6751] }, mega: [0.3146, 0.6854] },
  warden: { p1: { S: [0.3466, 0.6522], M: [0.3306, 0.6682], L: [0.3146, 0.6843] }, p2: { S: [0.2517, 0.738], M: [0.2345, 0.7541], L: [0.2173, 0.7701] }, p3: { S: [0.3455, 0.6545], M: [0.3295, 0.6705], L: [0.3146, 0.6854] }, mega: [0.3512, 0.6625] },
});

const SIZES = ['S', 'M', 'L'];
export function reach(bossId, phase, size, mega) {
  const r = REACH[bossId];
  if (!r) throw new RangeError(`boss-script reach: unknown boss ${String(bossId)}`);
  if (mega) return { x0: r.mega[0], x1: r.mega[1] };
  if (phase !== 1 && phase !== 2 && phase !== 3) throw new RangeError(`boss-script reach: phase is 1, 2 or 3, not ${String(phase)}`);
  if (!SIZES.includes(size)) throw new RangeError(`boss-script reach: size is S, M or L, not ${String(size)}`);
  const b = r['p' + phase][size];
  return { x0: b[0], x1: b[1] };
}

// ---- The world frame ------------------------------------------------------------------------
// The approved frame in world units, and one tank height in it (the modules'
// TANK_U = min(0.08 h, 0.0368 w)). Every module formula is evaluated here, at
// 12,000 x 5,520 "pixels", so its fractions are the 874 x 402 frame's.
const FW = WB_FW, FH = WB_H;
const U = Math.min(FH * 0.08, FW * 0.0368);

// The modules' easing and helpers (boss-cratermaw.js:118-129), as they are.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const c01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
const eOut = (k) => 1 - Math.pow(1 - c01(k), 3);
const eIn = (k) => Math.pow(c01(k), 3);

// ---- The records ----------------------------------------------------------------------------
const KINDS = ['phase', 'size', 'atk', 'mega', 'end', 'stage'];
const finite = Number.isFinite;
const applied = new WeakMap();   // script -> how many records it has read (the plan's cache key)
const plans = new WeakMap();     // script -> {n, plan}

export function createScript({ bossId, seed, openAt }, records = null) {
  if (!Object.prototype.hasOwnProperty.call(BOSSES, bossId)) throw new RangeError(`boss-script: unknown boss ${String(bossId)}`);
  if (!IMPL[bossId]) throw new RangeError(`boss-script: the ${bossId}'s poses are not in the boss script`);
  if (!finite(openAt)) throw new TypeError(`boss-script: openAt is a time in ms, not ${String(openAt)}`);
  const script = {
    bossId, seed, openAt,
    records: { phases: [], size: [], attacks: [], megaAt: null, end: null, stages: [], gen: 0 },
  };
  applied.set(script, 0);
  // script.boundKey(tMs) is boundKey(script, tMs) (below), not enumerable, so the script's fields stay these:
  // the shot test reads it from the script it is handed (public/wb/shot-state.js imports no boss script)
  Object.defineProperty(script, 'boundKey', { value: (tMs) => boundKey(script, tMs) });
  if (records) {
    // A snap's FightRecords, applied again as the fight applied them, in time
    // order (a tracking attack's lock after its first record: a stable sort).
    const recs = [
      ...(records.phases || []).map((p) => ({ kind: 'phase', phase: p.phase, at: p.at })),
      ...(records.size || []).map((s) => ({ kind: 'size', size: s.size, at: s.at })),
      ...(records.attacks || []).map((a) => ({ kind: 'atk', a })),
      ...(records.megaAt == null ? [] : [{ kind: 'mega', at: records.megaAt }]),
      ...(records.end ? [{ kind: 'end', end: records.end }] : []),
      ...(records.stages || []).map((s) => ({ kind: 'stage', stage: s.stage, at: s.at })),
    ];
    const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.kind === 'end' ? r.end.at : r.at);
    recs.sort((p, q) => at(p) - at(q));
    for (const r of recs) applyRecord(script, r);
  }
  return script;
}

export function applyRecord(script, rec) {
  if (!script || !script.records || !applied.has(script)) throw new TypeError('boss-script applyRecord: not a script made by createScript');
  if (!rec || !KINDS.includes(rec.kind)) throw new RangeError(`boss-script applyRecord: unknown record ${JSON.stringify(rec)}`);
  const R = script.records;
  let moves = true;
  if (rec.kind === 'phase') {
    if (![1, 2, 3].includes(rec.phase) || !finite(rec.at)) throw new RangeError(`boss-script applyRecord: a phase record is {phase: 1-3, at}, not ${JSON.stringify(rec)}`);
    R.phases.push({ phase: rec.phase, at: rec.at });
  } else if (rec.kind === 'size') {
    if (!SIZES.includes(rec.size) || !finite(rec.at)) throw new RangeError(`boss-script applyRecord: a size record is {size: S/M/L, at}, not ${JSON.stringify(rec)}`);
    R.size.push({ size: rec.size, at: rec.at });
  } else if (rec.kind === 'atk') {
    const a = rec.a;
    if (!a || a.id == null || typeof a.weapon !== 'string' || !finite(a.t0) || !finite(a.impactAt) || !Array.isArray(a.markers)) {
      throw new RangeError(`boss-script applyRecord: an attack record has id, weapon, t0, impactAt and markers: ${JSON.stringify(rec)}`);
    }
    R.attacks.push(a);
    moves = Object.prototype.hasOwnProperty.call(MOVES, a.weapon) && MOVES[a.weapon] === true;
  } else if (rec.kind === 'mega') {
    if (!finite(rec.at)) throw new RangeError(`boss-script applyRecord: a mega record is {at}, not ${JSON.stringify(rec)}`);
    R.megaAt = rec.at;
  } else if (rec.kind === 'stage') {
    if (!STAGES[script.bossId].includes(rec.stage) || !finite(rec.at)) throw new RangeError(`boss-script applyRecord: a stage record is {stage: ${STAGES[script.bossId].join('/')}, at}, not ${JSON.stringify(rec)}`);
    R.stages.push({ stage: rec.stage, at: rec.at });
  } else {
    if (!rec.end || !finite(rec.end.at)) throw new RangeError(`boss-script applyRecord: an end record is {end: {kind, at}}, not ${JSON.stringify(rec)}`);
    R.end = rec.end;
  }
  if (moves) R.gen++;
  applied.set(script, applied.get(script) + 1);
}

function planOf(script) {
  const n = applied.get(script);
  if (n === undefined) throw new TypeError('boss-script: not a script made by createScript');
  const hit = plans.get(script);
  if (hit && hit.n === n) return hit.plan;
  const plan = IMPL[script.bossId].plan(script);
  plans.set(script, { n, plan });
  return plan;
}

// The latest record of a list at or before tMs.
function latest(list, tMs) {
  let found = null;
  for (const r of list) if (r.at <= tMs && (!found || r.at >= found.at)) found = r;
  return found;
}
const phaseAt = (script, t) => { const p = latest(script.records.phases, t); return p ? p.phase : 1; };
const sizeAt = (script, t) => { const s = latest(script.records.size, t); return s ? s.size : 'S'; };
const megaAt = (script, t) => script.records.megaAt !== null && script.records.megaAt <= t;

// The time the pose is of: the end freezes it.
const frozen = (script, tMs) => (script.records.end && tMs > script.records.end.at ? script.records.end.at : tMs);

export function artPoseAt(script, tMs) {
  if (!finite(tMs)) throw new TypeError(`boss-script artPoseAt: tMs is a time in ms, not ${String(tMs)}`);
  const t = frozen(script, tMs);
  return IMPL[script.bossId].art(planOf(script), t, phaseAt(script, t), sizeAt(script, t), megaAt(script, t));
}

// size is the fight's (the hit volumes' form is size, or 'mega'), which the
// module-shaped pose need not carry: the Scorpion's mega form is drawn at
// size S twice over, whatever the fight's size. The stage is the latest stage
// record's (ruling C10-N13 A1), else the stage of a full bar.
const stageAt = (script, t) => { const s = latest(script.records.stages, t); return s ? s.stage : stageOf(script.bossId, 1); };
export function poseAt(script, tMs) {
  const t = frozen(script, tMs);
  return poseOfArt(script.bossId, artAt(script, tMs), sizeAt(script, t), stageAt(script, t));
}
// The art pose poseAt and weakSpotAt read at tMs: one evaluation for both (ruling C10-N13 section 6 S23 (4),
// C10-N32 (1)). The shot test asks a point's pose and then its weak spot at the same moment, and the art is
// the costly half of each, so the script keeps the last moment's art pose, with the records it was made from
// (how many it had read), and answers the next ask from it only at that same moment and with those same
// records; any other moment, or a record read since, evaluates afresh. It is the script's own: nothing may
// change it (artPoseAt gives a caller a fresh one to keep).
const ART = new WeakMap();       // script -> {n, tMs, a}
export function artAt(script, tMs) {
  const n = applied.get(script), last = ART.get(script);
  if (last && last.n === n && last.tMs === tMs) return last.a;
  const a = artPoseAt(script, tMs);
  ART.set(script, { n, tMs, a });
  return a;
}
// A boss whose derive and weak place the same rig from an art pose places it once per art pose
// (C10-N32 (1)): perArt(f)(a) is f(a), kept for that art pose object, which nothing changes once made
// (artAt's above, and a caller's own from artPoseAt), and f reads nothing else. Its answer is read,
// never changed. Only the art pose's own fields feed it, so every stage of that pose places the same rig.
const perArt = (f) => {
  const kept = new WeakMap();
  return (a) => {
    if (!kept.has(a)) kept.set(a, f(a));
    return kept.get(a);
  };
};
// The group of the shot test's bound at tMs (ruling C10-N32 (1); hit-volumes.js HIT[bossId].bound): 'mega' in
// the mega form, else the fight's size and phase, 'S1' to 'L3', read from the records alone (as poseAt reads
// them, the end freezing them), never from the art, so the shot test can pass over a point far from the boss
// before it evaluates a pose (it asks each script's own script.boundKey, createScript's). null for anything
// createScript did not make, or a time that is not a number.
export function boundKey(script, tMs) {
  if (!script || !applied.has(script) || !finite(tMs)) return null;
  const t = frozen(script, tMs);
  return megaAt(script, t) ? 'mega' : sizeAt(script, t) + phaseAt(script, t);
}
// The pose of an art pose a at the fight's size and damage stage: what poseAt
// answers, for tools/worldboss/hitshapes.mjs, which draws each pose at every
// stage it can be seen at. A boss with no BONES entry has no bones and a
// camera no bone needs.
const NO_CAM = Object.freeze({ ox: 0, oy: 0, D: null, mn: null, kz: 1 });
export function poseOfArt(bossId, a, size, stage) {
  const I = IMPL[bossId];
  if (!I) throw new RangeError(`boss-script poseOfArt: unknown boss ${String(bossId)}`);
  if (!STAGES[bossId].includes(stage)) throw new RangeError(`boss-script poseOfArt: ${bossId} has no damage stage ${String(stage)}`);
  const d = I.derive(a, stage);
  const pose = {
    x01: d.x01, y01: d.y01, r01: d.r01, facing: d.facing, act: d.act !== undefined ? d.act : a.act, phase: a.phase, size, mega: a.mega,
    plane: d.plane, hidden: d.hidden, parts: d.parts, key: d.key, stage,
    bones: null, cam: d.cam || NO_CAM, clip: d.clip === undefined ? null : d.clip,
  };
  if (typeof d.bones === 'function') lazyBones(pose, PARTS[bossId], d.bones);
  else pose.bones = d.bones || {};
  return pose;
}
// A ported boss's bones are built part by part, the first time they are asked for, and kept on that
// pose (ruling C10-N19 (2)). The hit test asks for a part's frames only when the point is inside the
// part's reach bound (shot-state.js placeSpheres), so a shell far from a part, or from the whole boss,
// never pays for that part's frames, and a server tests every shell point against a fresh pose.
// derive's bones(part) answers that part's frames alone, in BONES order. pose.boneFrames(part) (not
// enumerable: the pose's fields stay the header's) answers them (a part the boss has not throws a RangeError); pose.bones, read whole, holds every
// part's, built the first time it is read. Once bones has been read or set, boneFrames answers from
// it, so a frame changed or replaced there is the frame placed, as before the frames were lazy.
function lazyBones(pose, parts, build) {
  const memo = new Map();
  let all = null;
  const boneFrames = (part) => {
    // an unknown part throws however the frames stand (ruling C10-N23 (2))
    if (!parts.includes(part)) throw new RangeError(`boss-script: no part ${String(part)} (the parts: ${parts.join(', ')})`);
    if (all) return all;
    if (!memo.has(part)) memo.set(part, build(part));
    return memo.get(part);
  };
  Object.defineProperty(pose, 'bones', {
    enumerable: true, configurable: true,
    get() {
      if (!all) { const o = {}; for (const p of parts) Object.assign(o, boneFrames(p)); all = o; }
      return all;
    },
    set(v) { all = v; },
  });
  Object.defineProperty(pose, 'boneFrames', { value: boneFrames });
}

export function weakSpotAt(script, tMs) {
  return IMPL[script.bossId].weak(artAt(script, tMs));
}

// ---- the plan's framework, shared by every boss ---------------------------------------------
// Each boss lays its records out as runs, in time order, each until the next
// starts, and its thrown attacks as overlays over them ({g0, gi, kind, gEnd,
// ...}: they move limbs only, never the body).

// The records as the plan's events, in time order; at one moment the merge,
// a phase, then the attacks first(weapon) names (by default those in MOVES),
// then the rest, each in the order read. Cratermaw and the Scorpion name
// their body attacks, which take the body (and the limbs) before a thrown
// attack of the same moment is read: their thrown attacks joined MOVES
// (ruling C9-F10) and still go after. An attack is its first record that is
// not a cancel (R17: a
// cancel has no moment and its beat plays on as laid, ruling C9-F7); an
// attack whose weapon is not in the boss's weapons (a minion's bolt) is left
// out. extra(the records of one attack) adds fields to its event.
function recordEvents(R, weapons, extra, first = (w) => MOVES[w] === true) {
  const ev = [];
  let seq = 0;
  for (const p of R.phases) ev.push({ at: p.at, ord: 2, seq: seq++, kind: 'phase', phase: p.phase });
  if (R.megaAt !== null) ev.push({ at: R.megaAt, ord: 1, seq: seq++, kind: 'mega' });
  const byId = new Map();
  for (const a of R.attacks) { if (!byId.has(a.id)) byId.set(a.id, []); byId.get(a.id).push(a); }
  for (const vs of byId.values()) {
    const a = vs.find((v) => !v.cancel) || vs[0];
    if (!weapons[a.weapon]) continue;
    ev.push(Object.assign({ at: a.t0, ord: first(a.weapon) ? 3 : 4, seq: seq++, kind: 'atk', a }, extra ? extra(vs) : null));
  }
  ev.sort((p, q) => p.at - q.at || p.ord - q.ord || p.seq - q.seq);
  return ev;
}
// a new run starts at g0: drop every run that would start at or after it
function cut(runs, g0) { while (runs.length > 1 && runs[runs.length - 1].g0 >= g0) runs.pop(); }
// the run playing at t
function runAt(runs, t) {
  let lo = 0, hi = runs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].g0 <= t) lo = m; else hi = m - 1; }
  return runs[lo];
}
// The thrown attacks over a run: those laid while it played and, over a
// phase change's move and the run after it, those laid in the run the move
// took over. A phase change neither waits for a thrown attack nor cancels it
// (the server lands it on impactAt whatever the phase), so its beat plays on
// over the move to its end (C9-F2: the beat plays to impactAt and its
// recovery) and the limbs never snap back to rest. A body attack or the merge
// takes the limbs with the body. ovFrom(runs, g0), read before the move's
// cut, is where the move and the run after it take overlays from.
function ovFrom(runs, g0) { const r = runAt(runs, g0); return r.ov0 !== undefined ? r.ov0 : r.g0; }
// the overlay of a kind laid last at or before t over this run, or null
function lastOverlay(overlays, run, t, kind) {
  const from = run.ov0 !== undefined ? run.ov0 : run.g0;
  let found = null;
  for (const o of overlays) if (o.kind === kind && o.g0 >= from && o.g0 <= t) found = o;
  return found;
}

// ======================================================================================
// CRATERMAW (C9a): moved from boss-cratermaw.js (P2 checkpoint, sha1
// 2086084f71ee4d93191ddddde671ca2e298fe113). Line numbers are that file's.
// ======================================================================================
const IMPL = {};
IMPL.cratermaw = (() => {
  const ARENA = BOSSES.cratermaw.arena;

  // ---- the 3D core (:225-283) ----
  const TH0 = 0.56;
  const ELEV = 0.17;
  const FOC = 1100;
  const CE = Math.cos(ELEV), SE = Math.sin(ELEV);
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mul3(A, B) {
    return [
      A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  }
  const ap3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  const rx3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const ry3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  const rz3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  const ELM = [1, 0, 0, 0, CE, SE, 0, -SE, CE];
  const pose = (R, T) => ({ R: R || I3, T: T || [0, 0, 0] });
  // pose composition and inverse (:260-263, :1582-1586)
  function poseMul(P, R, T) {
    const t = T ? ap3(P.R, T[0], T[1], T[2]) : [0, 0, 0];
    return { R: R ? mul3(P.R, R) : P.R, T: [t[0] + P.T[0], t[1] + P.T[1], t[2] + P.T[2]] };
  }
  const poseInv = (P) => {
    const R = P.R, Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
    const t = ap3(Rt, P.T[0], P.T[1], P.T[2]);
    return { R: Rt, T: [-t[0], -t[1], -t[2]] };
  };
  const ALONG_X = [0, 0, 1, 0, 1, 0, -1, 0, 0];             // :453
  const UPF = [1, 0, 0, 0, 0, -1, 0, 1, 0];                 // :454
  const MAW = { x: 41, y: -58, hl: 9 };                     // :596
  const MAST = { x: -44, y: -96 };                          // :1575
  function mkView(cx, cy, k, yaw, pitch, bank, sq, off) {
    const R = mul3(ELM, mul3(ry3(yaw), mul3(rz3(pitch || 0), rx3(bank || 0))));
    const s = sq == null ? 1 : sq;
    const M = [R[0], R[1] * s, R[2], R[3], R[4] * s, R[5], R[6], R[7] * s, R[8]];
    const rp = ap3(R, 0, -50, 0), o = off || [0, 0, 0];
    return { R, M, N: R, c0: [-rp[0] + o[0], -50 * CE - rp[1] + o[1], 50 * SE - rp[2] + o[2]], cx, cy, k, foc: FOC, yaw, near: Math.cos(yaw) >= 0 ? 1 : -1 };
  }
  function frm(V, P, lc) {
    const A = P ? mul3(V.M, P.R) : V.M, N = P ? mul3(V.N, P.R) : V.N;
    const t = P ? ap3(V.M, P.T[0], P.T[1], P.T[2]) : null;
    const a0 = t ? [t[0] + V.c0[0], t[1] + V.c0[1], t[2] + V.c0[2]] : V.c0;
    const D = lc ? A[6] * lc[0] + A[7] * lc[1] + A[8] * lc[2] + a0[2] : a0[2];
    const p = V.foc / Math.max(V.foc * 0.22, V.foc - D);
    return { A, N, a0, kp: V.k * p, p, cx: V.cx, cy: V.cy, D, V };
  }
  const PX = (F, x, y, z) => F.cx + (F.A[0] * x + F.A[1] * y + F.A[2] * z + F.a0[0]) * F.kp;
  const PY = (F, x, y, z) => F.cy + (F.A[3] * x + F.A[4] * y + F.A[5] * z + F.a0[1]) * F.kp;
  const facing = (F, nx, ny, nz) => F.N[6] * nx + F.N[7] * ny + F.N[8] * nz;
  // two-bone IK (:207-217)
  function ik(sx, sy, tx, ty, L1, L2, kneeUp) {
    let dx = tx - sx, dy = ty - sy, d = Math.hypot(dx, dy) || 0.001;
    const dmax = L1 + L2 - 0.5, dmin = Math.abs(L1 - L2) + 2;
    if (d > dmax) { dx *= dmax / d; dy *= dmax / d; d = dmax; }
    if (d < dmin) { dx *= dmin / d; dy *= dmin / d; d = dmin; }
    const a = Math.atan2(dy, dx), b = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const e1x = sx + Math.cos(a - b) * L1, e1y = sy + Math.sin(a - b) * L1;
    const e2x = sx + Math.cos(a + b) * L1, e2y = sy + Math.sin(a + b) * L1;
    const up = kneeUp ? e1y <= e2y : (-e1y + 0.35 * e1x) >= (-e2y + 0.35 * e2x);
    return { ex: up ? e1x : e2x, ey: up ? e1y : e2y, wx: sx + dx, wy: sy + dy };
  }

  // ---- the rig: arms, poses, heights (:572, 591-623, 1089-1101, 1214-1235) ----
  const HULL_Z = 30;
  const SHOULDER = [27, -74], ARM_Z = 36, ARM_L1 = 54, ARM_L2 = 82;
  const VENT = { x: 13, y: -60 };
  const POSE = {
    rest: [94, -24, 0.35],
    move: [92, -40, 0.0],
    raise: [62, -138, -0.9],
    strike: [108, -2, 0.8],
    scoop: [108, -6, 1.1],
    feed: [88, -66, -1.9],
    tuck: [60, -132, -0.6],
    roar: [86, -134, -0.2],
    spread: [74, -118, -0.4],
  };
  const mixPose = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const frac = (v) => v - Math.floor(v);
  function actPose(s) {
    const act = s.act || 'idle';
    if (typeof s.slam === 'number' && s.slam > 0) return mixPose(POSE.raise, POSE.strike, eIn(s.slam));
    if (act === 'attack') {
      const a = c01(typeof s.atk === 'number' ? s.atk : frac((s.t || 0) / 1.6));
      if (a < 0.3) return mixPose(POSE.rest, POSE.scoop, ease(a / 0.3));
      if (a < 0.6) return mixPose(POSE.scoop, POSE.feed, ease((a - 0.3) / 0.3));
      if (a < 0.74) return POSE.feed.slice();
      return mixPose(POSE.feed, POSE.rest, ease((a - 0.74) / 0.26));
    }
    if (act === 'fly') return POSE.raise.slice();
    if (act === 'special') return POSE.tuck.slice();
    if (act === 'move') return POSE.move.slice();
    return POSE.rest.slice();
  }
  function armFrame(sgn, spread) {
    const R = mul3(ry3(sgn * 0.5 * spread), rx3(sgn * 0.42 * spread));
    return pose(R, [SHOULDER[0], SHOULDER[1], sgn * ARM_Z]);
  }
  function armJoints(pz) {
    return ik(0, 0, pz[0] - SHOULDER[0], pz[1] - SHOULDER[1], ARM_L1, ARM_L2);
  }
  const LADDER = { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 };
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);
  function heightPx(s) { return LADDER.S * (s.u || 30) * sizeMul(s.size) * (s.scale || 1); }
  function yawOf(s) {
    if (typeof s.yaw === 'number' && isFinite(s.yaw)) return s.yaw + (s.orbit || 0);
    let f = s.face == null ? 1 : +s.face;
    if (!isFinite(f)) f = 1;
    f = clamp(f, -1, 1);
    return lerp(Math.PI - TH0, TH0, (f + 1) / 2) + (s.orbit || 0);
  }
  function viewOf(s, H) {
    const k = H / 100, burrow = c01(s.burrow || 0), squash = c01(s.squash || 0);
    const yaw = yawOf(s);
    const dz = s.depth || 0;
    return mkView(s.x, s.groundY - (s.alt || 0) + burrow * H * 1.55, k, yaw, s.pitch || 0, s.bank || 0, 1 - 0.16 * squash, [0, SE * dz, CE * dz]);
  }
  // the bob drawBoss adds (:1437-1440): the view rides it, every part with it
  const bobOf = (s) => (s.act === 'move' && !s.reduced ? Math.sin((s.t || 0) * 15) * 0.6 : s.act === 'idle' && !s.reduced ? Math.sin((s.t || 0) * 2) * 0.4 : 0);
  // the weak spot on the flank that faces the viewer (:1472-1479)
  function coreAt(s) {
    const H = heightPx(s), V = viewOf(s, H);
    V.cy += bobOf(s) * V.k;
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }
  // the mega form (:2062-2069, 2089-2095): only what places it (the rest of
  // primeState is the drawing's)
  function megaH(s) { return LADDER.mega * (s.u || 30) * (s.scale || 1); }
  const MEGA_ARMS = [84, -126, -0.45], MEGA_SPREAD = 0.85;
  const MEGA_ROAR = [60, -134, -0.65];
  function primeState(s) {
    return Object.assign({ spread: MEGA_SPREAD, mawExt: 8, mega: true }, s, { arms: s.arms || MEGA_ARMS.slice() });
  }
  function coreAtMega(s) {
    const sp = primeState(s);
    const H = megaH(s), V = viewOf(sp, H);
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }

  // ---- the views' ground and choreography constants ----
  // groundFn (:2290-2299) with the arena's ground as the view's o.ground
  const G = (x) => { const v = +groundY01(ARENA, clamp(x / FW, 0, 1)); return v <= 1.5 ? v * FH : v; };
  const TANK_U = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const EASE_OUT = 0.81;
  // viewP2's leap height (:3021-3028), in tank heights of that view (ruling C9-F1)
  const JUMP_TH = (() => {
    const w = FW, h = FH;
    const u = Math.min(TANK_U(w, h) * EASE_OUT, (G(0.5 * w) - Math.max(6, h * 0.015)) / (1.81 * LADDER.M));
    const Hm = heightPx({ u, size: 'M' }), mTop = Math.max(6, h * 0.015);
    const jumpH = Math.max(0, Math.min(clamp(Math.min(G(0.37 * w), G(0.5 * w), G(0.565 * w), G(0.63 * w)) - h * 0.59, h * 0.09, h * 0.235),
      (G(0.5 * w) - mTop - 1.81 * Hm) / 0.42, Math.min(G(0.435 * w), G(0.5 * w), G(0.565 * w)) - mTop - 1.74 * Hm));
    return jumpH / u;
  })();
  // viewP3's eruption hop (:3203-3205), in tank heights of that view
  const HOP_U = TANK_U(FW, FH) * EASE_OUT;
  const hopTH = (lockX, land) => {
    const w = FW, h = FH, Hm = heightPx({ u: HOP_U, size: 'M' });
    const hopH = Math.max(0, Math.min(h * 0.2, Math.min(G(lockX * w), G(land * w), G((lockX * w + land * w) / 2)) - Math.max(6, h * 0.015) - 1.84 * Hm));
    return hopH / HOP_U;
  };
  const LAND = [0.37, 0.63];                   // viewP2's and viewP3's plateau spots (:3036-3040, 3189-3190)
  const ENTRY = { p1: { x: 0.5, face: -1 }, p2: { x: 0.5, face: 1 }, p3: { x: 0.63, face: -1 }, mega: { x: 0.5, face: 1 } };

  // ---- the loops and the beats ------------------------------------------------------------------
  // A segment as viewP1/P2's bossFrom (:2857-2876) reads it: d seconds, its
  // act, x1 (a frame fraction) or none, f1 (a facing) or none, lin, extra.
  // x0 and f0 are wherever the boss is when it starts (on the art's own
  // timeline exactly the art's). A loop's attack beats are held as stands
  // (stand) when no record comes; a spit's arms play over its stand when
  // one does.
  const P1_LOOP = [
    { d: 1.6, act: 'move', x1: 0.43 },              // 0.0-1.6 trundle 0.5 -> 0.43
    { d: 1.6, act: 'idle', stand: true },            // 1.6-3.2 Regolith Spit (left)
    { d: 0.7, act: 'idle', f1: 1 },                  // 3.2-3.9 turn
    { d: 1.5, act: 'move', x1: 0.57 },               // 3.9-5.4 trundle 0.43 -> 0.57
    { d: 1.6, act: 'idle', stand: true },            // 5.4-7.0 Regolith Spit (right)
    { d: 0.7, act: 'idle', f1: -1 },                 // 7.0-7.7 turn
    { d: 2.15, act: 'idle', stand: true },           // 7.7-9.85 Drill Charge
    { d: 0.45, act: 'idle' },                        // 9.85-10.3 (its landing crouch)
    { d: 1.7, act: 'move', x1: 0.5 },                // 10.3-12.0 back to 0.5
  ];
  const P2_LOOP = [
    { d: 0.375, act: 'idle' },                       // 0.0-0.375 (the first half of 0.0-0.75)
    { d: 3.825, act: 'idle', stand: true },          // 0.375-4.2 Moon Slam to 0.63 and the slam
    { d: 0.8, act: 'special', roar: true },          // 4.2-5.0 the roar (the Drillers burst out)
    { d: 0.6, act: 'idle', f1: -1 },                 // 5.0-5.6 turn
    { d: 3.85, act: 'idle', stand: true },           // 5.6-9.45 Moon Slam to 0.37 and the slam
    { d: 0.6, act: 'idle', f1: 1 },                  // 9.45-10.05 turn
    { d: 1.55, act: 'move', x1: 0.5 },               // 10.05-11.6 back to 0.5
    { d: 0.4, act: 'idle' },                         // 11.6-12.0
  ];
  // viewMega (:3408-3420) stands; DERIVED: the walk back to its stance after a
  // body attack moved it (viewP1's walk back, 10.3-12.0).
  const MEGA_LOOP = [
    { d: 1.7, act: 'move', x1: 0.5 },
    { d: Infinity, act: 'idle' },
  ];
  // Each view's loop, the segment it starts at, and where it picks up after
  // a beat (the segment after that beat in the art). viewP3 only burrows and
  // erupts: between, it stands.
  const LOOPS = {
    p1: { segs: P1_LOOP, start: 0, after: { drill: 8 }, otherwise: 0 },
    p2: { segs: P2_LOOP, start: 0, after: { leapR: 2, leapL: 5 }, otherwise: 0 },
    p3: null,
    mega: { segs: MEGA_LOOP, start: 1, after: {}, otherwise: 0 },
  };
  for (const L of Object.values(LOOPS)) if (L) L.len = L.segs.reduce((q, s) => q + s.d, 0);

  // The body attacks' beats: art segments from the art second a0, the art
  // moment of the impact.
  //   Drill Charge (viewP1 :2911-2918; its strip from 7.7, the hit at 9.75):
  //   rev up, ram to 0.33 (DERIVED: to its mirror 0.67 when the strip is on
  //   the right), the landing crouch. DERIVED: the Crown Grinder, which has
  //   no approved choreography, is this beat at mega size.
  const drillBeat = (side) => ({
    key: 'drill', a0: 7.7, ai: 9.75, face: side, turn: 0.7,
    segs: [
      { d: 1.5, act: 'special' },
      { d: 0.65, act: 'special', x1: side < 0 ? 0.33 : 1 - 0.33, ram: true },
      { d: 0.45, act: 'idle', land: true },
    ],
  });
  //   Moon Slam (viewP2 :3031-3052): the crouch (the second half of 0.0-0.75
  //   before the leap to 0.63, 5.6-6.0 before the one to 0.37), the 2.75 s
  //   leap to the record's landing circle, the slam.
  const leapBeat = (land) => (land >= 0.5
    ? { key: 'leapR', a0: 0.375, ai: 3.5, face: 1, turn: 0.6, segs: [{ d: 0.375, act: 'idle', crouch: true }, { d: 2.75, act: 'fly', x1: land, fly: true }, { d: 0.7, act: 'attack', slamEnd: 1, slam: true }] }
    : { key: 'leapL', a0: 5.6, ai: 8.75, face: -1, turn: 0.6, segs: [{ d: 0.4, act: 'idle', crouch: true }, { d: 2.75, act: 'fly', x1: land, fly: true }, { d: 0.7, act: 'attack', slamEnd: 1, slam: true }] });

  // Thrown attacks: Regolith Spit's scoop, feed and spit (viewP1 :2948: atk
  // over the 1.6 s attack; the first rock lands 1.6 x 0.72 + 0.62 + 0.55 s
  // after it starts) and the Orbital Drill's charge (viewMega :3412-3413: from
  // c0, the hit 2.3 s later, easing off for 0.6 s after it).
  const SPIT_D = 1.6, SPIT_IMPACT = 1.6 * 0.72 + 0.62 + 0.55;
  const ORB_IMPACT = 2.3, ORB_AFTER = 0.6;

  const WEAPONS = {
    drill_charge: 'drill', crown_grinder: 'drill', moon_slam: 'leap', undermine: 'under',
    regolith_spit: 'spit', orbital_drill: 'orbital',
  };
  const THROWN = ['spit', 'orbital'];   // the kinds thrown from where it stands
  const x01Of = (x) => (x - WB_FX) / FW;
  // which side of the frame's middle a body attack's marker lies on
  const sideOf = (m) => (x01Of(m.k === 'strip' ? (m.x0 + m.x1) / 2 : m.x) < 0.5 ? -1 : 1);

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts
  // (times in ms):
  //   loop   {g0, view, x, face, i}            the view's loop from segment i
  //   stand  {g0, view, x, face, s0}           the entrance, viewP3's waits, the merge
  //   move   {g0, g1, x0, x1, f0, f1}          a phase change's transition
  //   beat   {g0, gi, a0, ai, segs, gEnd}      a Drill Charge or a Moon Slam
  //   under  {g0, gi, ..., gEnd}               an Undermine
  // and the thrown attacks' arm beats, {g0, gi, kind, sigma, gEnd}, which play
  // over a loop or a stand that was already running when they began, and on
  // over a phase change's move and the run after it (lastOverlay). Every
  // run keeps prev, the act (and slamEnd) it took over from, for bossFrom's
  // blend of the arms.
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const ctx = { runs, overlays, startAt };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1', mega: false, x: ENTRY.p1.x, face: ENTRY.p1.face, prev: { act: 'idle' } });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', mega: false, x: ENTRY.p1.x, face: ENTRY.p1.face, i: LOOPS.p1.start, prev: { act: 'idle' } });
    const endAt = R.end ? R.end.at : Infinity;
    // the events (the framework's recordEvents), an Undermine with its lock;
    // at one moment a body attack before a thrown one
    const ev = recordEvents(R, WEAPONS, (vs) => ({ lock: vs.find((v) => !v.cancel && finite(v.lockAt)) || null }), (w) => !THROWN.includes(WEAPONS[w]));
    // busy: until the body is free (a body beat, a phase change's move, the
    // merge); limbs: until the arms are free (a body beat, which takes them
    // with the body, or the merge; never a move, ruling C9-F11)
    let busy = -Infinity, limbs = -Infinity, view = 'p1', mega = false, megaT0 = null;
    const lastEnd = { spit: -Infinity, orbital: -Infinity };
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema
        // draws those 6 s, and the mega form then stands where it ends
        const prev = stateAt(ctx, e.at).prev;
        cut(runs, e.at);
        megaT0 = e.at + MERGE_MS;
        runs.push({ type: 'stand', g0: e.at, view: 'mega', mega: true, x: ENTRY.mega.x, face: ENTRY.mega.face, merge: true, megaT0, prev });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', mega: true, x: ENTRY.mega.x, face: ENTRY.mega.face, i: LOOPS.mega.start, megaT0, prev: { act: 'idle' } });
        busy = limbs = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;               // the mega form keeps its own loop
        const g0 = Math.max(e.at, busy), st = stateAt(ctx, g0), g1 = g0 + TRANSITION_MS;
        const to = ENTRY[next], ov0 = ovFrom(runs, g0);    // a spit laid before it plays on over it
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, mega, x0: st.x, x1: to.x, f0: st.face, f1: to.face, prev: st.prev, ov0 });
        const prev = { act: to.x !== st.x ? 'move' : 'idle' };
        runs.push(LOOPS[next]
          ? { type: 'loop', g0: g1, view: next, mega, x: to.x, face: to.face, i: LOOPS[next].start, prev, ov0 }
          : { type: 'stand', g0: g1, view: next, mega, x: to.x, face: to.face, prev, ov0 });
        busy = g1; view = next;
        continue;
      }
      const a = e.a, kind = WEAPONS[a.weapon];
      if (mega && (kind === 'leap' || kind === 'under')) continue;   // spec 3.0: no flying or burrowing
      if (THROWN.includes(kind)) {
        // thrown from where it stands: the arms only, while the arms are free
        // (over a phase change's move too; never while a body beat has them,
        // an Undermine's burrow among them), one at a time (the first wins)
        if (a.t0 < limbs || !(a.impactAt > a.t0) || a.t0 < lastEnd[kind]) continue;
        const art = kind === 'spit' ? SPIT_IMPACT : ORB_IMPACT;
        const sigma = art / ((a.impactAt - a.t0) / 1000);
        const gEnd = kind === 'spit' ? a.t0 + (SPIT_D / sigma) * 1000 : a.impactAt + ORB_AFTER * 1000;
        overlays.push({ g0: a.t0, gi: a.impactAt, kind, sigma, gEnd });
        lastEnd[kind] = gEnd;
        continue;
      }
      // a body attack: from when the body is free, landing on impactAt
      const g0 = Math.max(a.t0, busy);
      if (!(a.impactAt > g0)) continue;                    // no time left: it lands without the body
      const st = stateAt(ctx, g0);
      cut(runs, g0);
      const run = kind === 'under' ? underRun(a, e.lock, g0, st)
        : beatRun(kind === 'leap' ? leapBeat(x01Of(a.markers[0].x)) : drillBeat(sideOf(a.markers[0])), g0, a.impactAt, st);
      Object.assign(run, { view, mega, megaT0 });
      runs.push(run);
      const end = evalRun(ctx, run, run.gEnd);
      const L = LOOPS[view];
      const prev = { act: end.s.act, slamEnd: end.slamEnd };
      runs.push(L
        ? { type: 'loop', g0: run.gEnd, view, mega, megaT0, x: end.s.x01, face: end.s.face, i: L.after[run.key] !== undefined ? L.after[run.key] : L.otherwise, prev }
        : { type: 'stand', g0: run.gEnd, view, mega, megaT0, x: end.s.x01, face: end.s.face, s0: run.after || null, prev });
      busy = limbs = run.gEnd;
    }
    return ctx;
  }

  // A body beat: its segments laid in art time from a0, after a turn when the
  // boss does not face where it goes (the views' own turns, 0.7 s in p1 and
  // 0.6 s in p2; from mid-turn too), the part before the impact time-scaled
  // into [g0, gi].
  function beatRun(B, g0, gi, st) {
    const segs = [];
    if (st.face !== B.face) segs.push({ d: B.turn, act: 'idle', f1: B.face });
    for (const s of B.segs) segs.push(Object.assign({}, s));
    let x = st.x, f = st.face, a = B.a0 - (segs.length - B.segs.length) * B.turn;
    const a0 = a;
    for (const s of segs) {
      Object.assign(s, { a, b: a + s.d, x0: x, f0: f });
      a = s.b;
      if (s.x1 !== undefined) x = s.x1;
      if (s.f1 !== undefined) f = s.f1;
    }
    const sigma = (B.ai - a0) / ((gi - g0) / 1000);
    return { type: 'beat', key: B.key, g0, gi, a0, ai: B.ai, sigma, gEnd: gi + (a - B.ai) * 1000, segs, prev: st.prev };
  }

  // An Undermine (viewP3 :3188-3225): the dive where it stands (k 5.2-6.0 of
  // the cycle before: art -0.8..0), the tunnel (0-1.5) toward the circle,
  // first where the record put it and, from its lock on, the locked one (the
  // path bends, it never jumps: a pose shown never changes), the eruption at
  // 1.5 under the locked circle and the hop to the nearer plateau spot,
  // surfaced with the louvres open (2.0-5.2). The part before the eruption
  // is time-scaled into [g0, impactAt].
  function underRun(a, lock, g0, st) {
    const first = x01Of(a.markers[0].x);
    const lockX = lock ? x01Of(lock.markers[0].x) : first;
    // where it surfaces from a circle at x: the nearer plateau spot, facing the way it hops
    const landOf = (x) => (Math.abs(x - LAND[0]) <= Math.abs(x - LAND[1]) ? LAND[0] : LAND[1]);
    const faceOf = (x) => (landOf(x) > x ? 1 : landOf(x) < x ? -1 : (st.face < 0 ? -1 : 1));
    const land = landOf(lockX), face = faceOf(lockX);
    const a0 = -0.8, ai = 1.5, aEnd = 5.2, gi = a.impactAt;
    const sigma = (ai - a0) / ((gi - g0) / 1000);
    const kLock = lock ? clamp(a0 + sigma * (lock.lockAt - g0) / 1000, 0, ai) : ai;
    return {
      type: 'under', key: 'under', g0, gi, a0, ai, sigma, gEnd: gi + (aEnd - ai) * 1000,
      from: st.x, diveFace: st.face < 0 ? -1 : 1, first, firstFace: faceOf(first), lockX, kLock, land, face, hop: hopTH(lockX, land),
      after: { squash: 0, vent: 0 }, prev: st.prev,
    };
  }

  // ---- evaluation -----------------------------------------------------------------------------
  // where a new run starts from: the pose at g0 of the run it cuts
  function stateAt(ctx, g0) {
    const e = evalRun(ctx, runAt(ctx.runs, g0), g0);
    return { x: e.s.x01, face: e.s.face, prev: { act: e.s.act, slamEnd: e.slamEnd } };
  }

  // bossFrom (:2857-2876) on one laid segment at k, el art seconds into it
  function fromSeg(seg, k, el) {
    const kk = seg.lin ? k : ease(k);
    const x1 = seg.x1 === undefined ? seg.x0 : seg.x1;
    const s = { x01: lerp(seg.x0, x1, kk), face: lerp(seg.f0, seg.f1 === undefined ? seg.f0 : seg.f1, ease(k)), act: seg.act };
    if (seg.act === 'move') s.roll = el * 34 * (((x1 - seg.x0) * s.face) < 0 ? -1 : 1);
    return s;
  }
  // bossFrom's blend of the arms across an act change (:2870-2874)
  function blend(s, el, prev) {
    if (!Array.isArray(s.arms) && prev && prev.act !== s.act && el < 0.35) {
      const ps = Object.assign({}, s, { act: prev.act, atk: 1, slam: prev.slamEnd || 0 });
      s.arms = mixPose(actPose(ps), actPose(s), ease(el / 0.35));
    }
  }

  // A loop at t: walk its segments from the run's start, each starting where
  // the one before left the boss. After one whole loop the states repeat, so
  // whole loops beyond it are stepped over.
  function loopAt(run, t) {
    const L = LOOPS[run.view], segs = L.segs, n = segs.length;
    let x = run.x, f = run.face, i = run.i, a = run.g0, prev = run.prev, walked = 0;
    for (;;) {
      const S = segs[i], b = a + S.d * 1000;
      if (t < b) return { seg: Object.assign({}, S, { a, b, x0: x, f0: f }), prev };
      prev = { act: S.act };
      if (S.x1 !== undefined) x = S.x1;
      if (S.f1 !== undefined) f = S.f1;
      a = b; i = (i + 1) % n; walked++;
      if (walked === n && t - a > L.len * 1000) a += Math.floor((t - a) / (L.len * 1000)) * L.len * 1000;
    }
  }

  // The thrown attack of a kind playing at t over this run, or the last one
  // that ended in it: {o, el (art seconds in), on}.
  function overlayAt(ctx, run, t, kind) {
    const found = lastOverlay(ctx.overlays, run, t, kind);
    if (!found) return null;
    const art = kind === 'spit' ? SPIT_IMPACT : ORB_IMPACT;
    const el = t <= found.gi ? found.sigma * (t - found.g0) / 1000 : art + (t - found.gi) / 1000;
    return { o: found, el, on: t < found.gEnd };
  }

  // the mega form's stance at its loop time tau, charged ch (viewMega :3413-3418)
  function megaStance(tau, ch) {
    const P = 12, TAU = Math.PI * 2;
    const arms = mixPose(mixPose(MEGA_ARMS, [76, -130, -0.5], 0.5 + 0.5 * Math.sin(TAU * tau / P * 2 + 1)), MEGA_ROAR, ch * 0.85);
    return { orbit: 0.22 * Math.sin(TAU * tau / P), arms, spread: lerp(MEGA_SPREAD, 1, ch), charge: ch };
  }

  // The module-shaped pose of a run at t (without the clock, the ground's
  // height, the phase or the size): {s, slamEnd}.
  function evalRun(ctx, run, t) {
    if (run.type === 'beat') return beatAt(run, t);
    if (run.type === 'under') return { s: underAt(run, t) };
    // a loop, a stand or a phase change's move (one eased move and turn to the
    // next view's stance, one segment), with the thrown attacks' arms over it
    let seg, prev;
    if (run.type === 'loop') ({ seg, prev } = loopAt(run, t));
    else if (run.type === 'move') { seg = { act: run.x1 !== run.x0 ? 'move' : 'idle', x0: run.x0, x1: run.x1, f0: run.f0, f1: run.f1, a: run.g0, b: run.g1 }; prev = run.prev; }
    else { seg = { act: 'idle', x0: run.x, f0: run.face, a: run.g0, b: Infinity }; prev = run.prev; }
    const el = (t - seg.a) / 1000, k = isFinite(seg.b) ? c01((t - seg.a) / (seg.b - seg.a)) : 0;
    const s = Object.assign(fromSeg(seg, k, el), run.s0 || {});
    if (seg.roar) s.arms = mixPose(POSE.rest, POSE.roar, Math.sin(Math.PI * k));   // viewP2 :3059
    if (run.mega) {
      const tau = run.merge ? 0 : (t - run.megaT0) / 1000;
      let ch = 0;
      const orb = run.merge ? null : overlayAt(ctx, run, t, 'orbital');
      if (orb && orb.el < ORB_IMPACT + ORB_AFTER) ch = Math.min(1, orb.el / 0.6, (ORB_IMPACT + ORB_AFTER - orb.el) / 0.5);
      Object.assign(s, megaStance(tau, ch));
    }
    const sp = run.merge ? null : overlayAt(ctx, run, t, 'spit');
    if (sp && sp.on) { s.act = 'attack'; s.atk = c01(sp.el / SPIT_D); }
    // bossFrom's blend from the act that was showing when this piece began:
    // the segment's start, or a spit's start or end within it
    let p0 = seg.a, from = prev.act, slamEnd = prev.slamEnd;
    const spanned = sp && sp.o.g0 < seg.a && sp.o.gEnd >= seg.a;     // a spit was on when the segment began
    if (spanned) { from = 'attack'; slamEnd = 0; }
    if (sp && sp.on && sp.o.g0 > seg.a) { p0 = sp.o.g0; from = seg.act; slamEnd = 0; }
    if (sp && !sp.on && sp.o.gEnd > seg.a) { p0 = sp.o.gEnd; from = 'attack'; slamEnd = 0; }
    if (!run.mega) blend(s, (t - p0) / 1000, { act: from, slamEnd });
    return { s };
  }

  // A beat at t: its art time, then the segment (viewP1/P2's extras).
  function beatAt(run, t) {
    const tau = t <= run.gi ? run.a0 + run.sigma * (t - run.g0) / 1000 : run.ai + (t - run.gi) / 1000;
    let i = 0;
    while (i < run.segs.length - 1 && tau >= run.segs[i].b) i++;
    const seg = run.segs[i];
    const prev = i ? { act: run.segs[i - 1].act, slamEnd: run.segs[i - 1].slamEnd } : run.prev;
    const el = tau - seg.a, k = c01(el / seg.d);
    const s = fromSeg(seg, k, el);
    if (seg.ram) {
      // viewP1 :2914
      s.x01 = lerp(seg.x0, seg.x1, Math.pow(k, 1.7)); s.roll = -k * 240; s.arms = POSE.tuck.slice(); s.pitch = 0.06 * Math.sin(Math.PI * k);
    }
    if (seg.land) s.squash = (1 - k) * 0.6;                         // viewP1 :2915
    if (seg.fly) {
      // viewP2 :3045-3058
      const lift = Math.pow(Math.sin(Math.PI * k), 0.75), sg = seg.f0 > 0 ? 1 : -1;
      s.alt = JUMP_TH * lift;
      s.x01 = lerp(seg.x0, seg.x1, ease(k));
      s.jets = k < 0.22 ? 1 - (k / 0.22) * 0.38 : k > 0.78 ? 0.62 + 0.38 * (k - 0.78) / 0.22 : 0.62 + 0.06 * Math.sin(tau * 11);
      s.slam = k > 0.8 ? (k - 0.8) / 0.2 : 0;
      s.spin = 0.6;
      const arc = Math.sin(Math.PI * k);
      s.depth = 42 * arc;
      s.yaw = (sg > 0 ? TH0 : Math.PI - TH0) + sg * 0.42 * arc;
      s.bank = -0.1 * arc * sg;
      s.pitch = lerp(-0.12, 0.16, ease(k));
    }
    if (seg.slam) { s.slam = 1; s.atk = 0; s.arms = mixPose(POSE.strike, POSE.rest, ease(k)); s.squash = Math.max(0, 1 - k * 2.2); }   // :3060
    if (seg.crouch) { s.squash = k; s.arms = mixPose(POSE.rest, POSE.raise, ease(k)); }                                              // :3061
    if (!run.mega) blend(s, el, prev);
    return { s, slamEnd: seg.slamEnd };
  }

  // An Undermine at t (viewP3's st(), :3197-3221), k the cycle's art time.
  function underAt(run, t) {
    const k = t <= run.gi ? run.a0 + run.sigma * (t - run.g0) / 1000 : run.ai + (t - run.gi) / 1000;
    if (k < 0) {
      // the dive, where it stood, facing as it did (the cycle before's)
      const q = (k + 0.8) / 0.8, sg = run.diveFace, base = sg > 0 ? TH0 : Math.PI - TH0;
      return { face: sg, x01: run.from, act: 'special', pitch: lerp(0, 0.95, ease(q * 1.6)), burrow: eIn(q), arms: POSE.tuck.slice(), yaw: base + sg * 0.5 * ease(q) };
    }
    // tunnelling, it faces the way it will hop out: from the first circle until the lock
    const sg = k < run.kLock ? run.firstFace : run.face, base = sg > 0 ? TH0 : Math.PI - TH0;
    const s = { face: sg };
    if (k < 1.5) {
      const e = (kk) => ease(kk / 1.5);
      let x;
      if (k < run.kLock) x = lerp(run.from, run.first, e(k));
      else {
        const eL = e(run.kLock), xL = lerp(run.from, run.first, eL);
        x = eL >= 1 ? run.lockX : xL + (run.lockX - xL) * (e(k) - eL) / (1 - eL);
      }
      Object.assign(s, { burrow: 1, x01: x, act: 'special' });
    } else if (k < 2.0) {
      const q = (k - 1.5) / 0.5;
      Object.assign(s, {
        x01: lerp(run.lockX, run.land, ease(q)), burrow: Math.max(0, 1 - q * 3), alt: Math.sin(Math.PI * q) * run.hop, pitch: lerp(-0.7, 0.1, q),
        act: 'fly', jets: 0.6 * (1 - q), arms: POSE.tuck.slice(), yaw: base - sg * (1 - eOut(q)) * 1.5, depth: 30 * Math.sin(Math.PI * q),
      });
    } else {
      Object.assign(s, { x01: run.land, act: 'idle', squash: Math.max(0, 1 - (k - 2.0) / 0.3) * 0.8 });
      s.vent = k < 2.2 ? (k - 2.0) / 0.2 : k > 5.05 ? Math.max(0, 1 - (k - 5.05) / 0.15) : 1;
      if (k > 2.2 && k < 5.0) s.arms = mixPose(POSE.rest, [74, -30, 0.5], 0.5 + 0.5 * Math.sin((k - 2.2) * 3));
    }
    return s;
  }

  // ---- the boss's answers -----------------------------------------------------------------------
  function art(ctx, t, phase, size, mega) {
    const run = runAt(ctx.runs, t);
    const { s } = evalRun(ctx, run, t);
    // a ram in the mega form (DERIVED): it keeps its stance's slow turn and,
    // where the beat does not move them, its guard
    if (run.mega && run.type === 'beat') {
      const m = megaStance((t - run.megaT0) / 1000, 0);
      s.orbit = m.orbit; s.spread = m.spread; s.charge = 0;
      if (!Array.isArray(s.arms)) s.arms = m.arms;
    }
    const out = { t: (t - ctx.startAt) / 1000, x01: s.x01, groundY01: G(s.x01 * FW) / FH };
    for (const k of Object.keys(s)) if (k !== 'x01' && s[k] !== undefined) out[k] = s[k];
    out.phase = phase; out.size = size; out.mega = mega;
    return out;
  }
  // the pose a at the world frame, as the drawing places it
  function worldS(a) {
    const s = Object.assign({}, a, { x: a.x01 * FW, groundY: a.groundY01 * FH, u: U, reduced: false });
    delete s.x01; delete s.groundY01;
    if (a.alt !== undefined) s.alt = a.alt * U;
    return s;
  }
  // drawBoss (:1418-1460) and rigList's arms (:1252-1262, 1290-1296), placed
  function derive(a) {
    const s = worldS(a), mega = !!a.mega;
    const sp = mega ? primeState(s) : s;
    const H = mega ? megaH(s) : heightPx(s);
    const V = viewOf(sp, H);
    if (sp.bob !== false) V.cy += bobOf(sp) * V.k;
    const F0 = frm(V, pose(), [0, -50, 0]);
    const bx = PX(F0, 0, -50, 0), by = PY(F0, 0, -50, 0);
    const body = { x01: bx / FW, y01: by / FH, rot: Math.atan2(PY(F0, 0, -100, 0) - by, PX(F0, 0, -100, 0) - bx), scale: F0.p };
    const pz = Array.isArray(sp.arms) ? sp.arms : actPose(sp);
    const swayPh = (sp.t || 0) * 1.7;
    const armP = (sgn) => {
      const d = sgn === V.near ? 0 : 1.3;
      return [pz[0] + Math.sin(swayPh + d) * 2.2, pz[1] + Math.cos(swayPh * 0.8 + d * 0.85) * 2, pz[2]];
    };
    const spread = c01(sp.spread || 0);
    const arm = (sgn) => {
      const J = armJoints(armP(sgn));
      const F = frm(V, armFrame(sgn, spread), [J.ex * 0.6, J.ey * 0.6, 0]);
      const ox = PX(F, 0, 0, 0), oy = PY(F, 0, 0, 0);
      return { x01: ox / FW, y01: oy / FH, rot: Math.atan2(PY(F, J.wx, J.wy, 0) - oy, PX(F, J.wx, J.wy, 0) - ox), scale: F.p };
    };
    const burrow = c01(sp.burrow || 0);
    return {
      x01: body.x01, y01: body.y01, r01: H / 2 / FH, facing: V.near, plane: 'play', hidden: burrow >= 1,
      parts: { body, armR: arm(1), armL: arm(-1) },
      key: (mega ? 'mega-' : '') + (burrow > 0 ? 'burrow' : a.act || 'idle') + (V.near < 0 ? '-l' : '-r'),
      bones: (part) => bonesOf(sp, V, mega, pz, armP, spread, part),
      cam: { ox: V.cx, oy: V.cy, D: FOC, mn: 0.22, kz: 1 / V.k },
      // drawBoss clips a sinking boss at its flat ground line, groundY + 0.5 (clipAboveGround :1483-1491)
      clip: burrow > 0 && burrow < 1 ? a.groundY01 + 0.5 / FH : null,
    };
  }
  // The bones (ruling C10-N13 6, C10b commit 1), each from the rig's own expressions as the module draws
  // it (drawArm :1114-1173, pin :1171, drawGauntlet :1777-1811, armGeom :1595-1602, drawPrime's crown and
  // mast :2129-2133, drawSuitPart :2043-2047, drawMast :1907-1920): m maps the bone's local frame (world
  // units at w = 1: design units x k) to the camera (X, Y, Z in world units; Z x kz is the module's
  // depth D), w the perspective factor of the frm the module draws the piece with, or null where it
  // draws it with several (the body, the jaws, the crown, the dish: cam gives it point by point).
  // The boom ram's local x is stretched by its length over RAM_L0 design units (it slides in and out).
  // One part's bones at a time (ruling C10-N19 (2): poseOfArt builds a part's frames when they are asked for).
  const RAM_L0 = 40;
  function bonesOf(sp, V, mega, pz, armP, spread, part) {
    if (!Object.prototype.hasOwnProperty.call(BONES.cratermaw, part)) throw new RangeError(`boss-script: cratermaw has no part ${String(part)}`);
    const k = V.k;
    // m of the pose P (body coords), turned by Rb about tb (in P's coords) and stretched sx along x
    const M = (P, tb, Rb, sx) => {
      const A = mul3(V.M, P.R), L = mul3(A, Rb || I3), s = sx || 1;
      const c = ap3(A, tb[0], tb[1], tb[2]), t = ap3(V.M, P.T[0], P.T[1], P.T[2]);
      return [L[0] * s, L[1], L[2], k * (c[0] + t[0] + V.c0[0]), L[3] * s, L[4], L[5], k * (c[1] + t[1] + V.c0[1]), L[6] * s, L[7], L[8], k * (c[2] + t[2] + V.c0[2])];
    };
    const Z3 = [0, 0, 0];
    const out = {};
    if (part === 'body') {
      out.body = { m: M(pose(), Z3, null, 1), w: null }; out.body_crown = null; out.body_dish = null;
      if (mega) {
        const spin = -(sp.t || 0) * (sp.reduced ? 0.5 : 1.3) * (sp.crownRate || 1);
        out.body_crown = { m: M(poseMul(pose(ALONG_X, [MAW.x, MAW.y, 0]), rz3(spin), [0, 0, MAW.hl + (sp.mawExt || 0)]), Z3, null, 1), w: null };
        const PM = poseMul(pose(), UPF, [MAST.x, MAST.y, 0]), top2 = 9 + lerp(8, 22, 1) + lerp(4, 16, 1);
        out.body_dish = { m: M(poseMul(PM, ry3(-lerp(0.62, 0.95, c01(sp.charge || 0))), [0, 0, top2 + 2]), Z3, null, 1), w: null };
      }
    }
    for (const sgn of [1, -1]) {
      const b = sgn > 0 ? 'armR' : 'armL';
      if (b !== part) continue;
      const PA = armFrame(sgn, spread), J = armJoints(armP(sgn));
      const F = frm(V, PA, [J.ex * 0.6, J.ey * 0.6, 0]), w = F.p;
      const bdx = J.ex, bdy = J.ey, bl = Math.hypot(bdx, bdy) || 1, bnx = -bdy / bl, bny = bdx / bl;
      const ax = -12, ay = 12, px = bdx * 0.55 + bnx * 6.5, py = bdy * 0.55 + bny * 6.5;
      const fdx = J.wx - J.ex, fdy = J.wy - J.ey, fl = Math.hypot(fdx, fdy) || 1, fnx = -fdy / fl, fny = fdx / fl;
      const sd = fnx > 0 ? 1 : -1;
      const q0 = [J.ex + fdx * 0.1 + fnx * 6.4 * sd, J.ey + fdy * 0.1 + fny * 6.4 * sd], q1 = [J.ex + fdx * 0.76 + fnx * 4.6 * sd, J.ey + fdy * 0.76 + fny * 4.6 * sd];
      const pinOf = (P) => ({ m: M(P, Z3, null, 1), w: frm(V, P, [0, 0, 0]).p });
      out[b + '_boom'] = { m: M(PA, Z3, rz3(Math.atan2(J.ey, J.ex)), 1), w };
      out[b + '_boomram'] = { m: M(PA, [ax, ay, 0], rz3(Math.atan2(py - ay, px - ax)), Math.hypot(px - ax, py - ay) / RAM_L0), w };
      out[b + '_stick'] = { m: M(PA, [J.ex, J.ey, 0], rz3(Math.atan2(fdy, fdx)), 1), w };
      out[b + '_stickram'] = { m: M(PA, [q0[0], q0[1], 0], rz3(Math.atan2(q1[1] - q0[1], q1[0] - q0[0])), 1), w };
      out[b + '_pinS'] = pinOf(poseMul(PA, null, [0, 0, 0]));
      out[b + '_pinE'] = pinOf(poseMul(PA, null, [J.ex, J.ey, 0]));
      const PB = poseMul(PA, rz3(Math.atan2(fdy, fdx) + pz[2]), [J.wx, J.wy, 0]);
      if (!mega) {
        out[b + '_bucket'] = { m: M(PB, Z3, null, 1), w: frm(V, PB, [12, 0, 0]).p };
        out[b + '_pinB'] = pinOf(poseMul(PB, null, [0, 0, 0]));
        out[b + '_sleeve'] = null; out[b + '_jaws'] = null;
      } else {
        // the gauntlet (armGeom's PS and PB; the giant bucket rides the sleeve, drawSuitPart's rel)
        const dx = fdx / fl, dy = fdy / fl;
        const PS = poseMul(PA, [-dy, 0, dx, dx, 0, dy, 0, 1, 0], [J.ex, J.ey, 0]);
        const rel = poseMul(poseInv(PS), PB.R, PB.T), PBk = poseMul(PS, rel.R, rel.T);
        out[b + '_bucket'] = { m: M(PBk, Z3, null, 1), w: frm(V, PBk, [16, 0, 0]).p };
        out[b + '_pinB'] = null;
        out[b + '_sleeve'] = { m: M(PS, Z3, null, 1), w: frm(V, PS, [0, 0, fl * 0.5]).p };
        out[b + '_jaws'] = { m: M(PS, Z3, null, 1), w: null };
      }
    }
    // in BONES order
    const o = {};
    for (const id of Object.keys(BONES.cratermaw[part])) o[id] = out[id];
    return o;
  }
  // The weak spot: the module's own core (coreAt / coreAtMega). Exposure
  // (R16): the louvres open as the eruption's art opens them (vent), and the
  // core the art draws grows with them, 7.2 + 1.8 vent (drawVentCore :746),
  // so the circle grows by that ratio; exposed while the art's ring round the
  // open core shows (vent > 0.4, :773). The mega form's louvres stay as the
  // approved mega view draws them, shut.
  function weak(a) {
    const s = worldS(a);
    const c = a.mega ? coreAtMega(s) : coreAt(s);
    const vent = c01(s.vent || 0);
    return { x01: c.x / FW, y01: c.y / FH, r01: (c.r / FH) * (7.2 + 1.8 * vent) / 7.2, exposed: vent > 0.4 };
  }
  return { plan, art, derive, weak };
})();

// ======================================================================================
// THE CRYSTAL SCORPION (C9b): moved from boss-scorpion.js (P2 checkpoint, sha1
// 328ba935e9c9fd8d0eba3dc73592fdedee6b6a0a; line numbers are that file's), and
// the cave it climbs from arenas.js (Plan P's P10 checkpoint, sha1
// 55e3926e416b873a980074cc5bb4a6a7301aa674: the Geode's cave outline, the same
// in every checkpoint of that file and in the arena the approved views were
// drawn on; its line numbers are marked arenas.js). The rig is posed in the
// views' world space: one camera for the whole frame and a root {o, F, U} in
// boss units (BK tank heights each) that walks the floor, climbs the cave's
// wall and roof (at depth ZW, behind the play plane) and falls.
// ======================================================================================
IMPL.scorpion = (() => {
  const ARENA = BOSSES.scorpion.arena;

  // ---- the module's helpers (:84-107), as they are ----
  const TAU = Math.PI * 2, DEG = Math.PI / 180;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eIn = (k) => { k = c01(k); return k * k * k; };
  const eIO = (k) => { k = c01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const frac = (v) => v - Math.floor(v);
  const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a)));
  const wrap = (t, P) => ((t % P) + P) % P;
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);
  const BK = 4.0 / 2.6;

  // ---- 3D math (:157-241): world x right, y up, z toward the viewer ----
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vmad = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function vortho(v, n) {
    let r = vsub(v, vmul(n, vdot(v, n)));
    if (vlen(r) < 1e-4) r = vsub([0, 0, 1], vmul(n, n[2]));
    if (vlen(r) < 1e-4) r = vsub([1, 0, 0], vmul(n, n[0]));
    return vnorm(r);
  }
  function qRot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  }
  function qSlerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    let bb = b;
    if (d < 0) { d = -d; bb = [-b[0], -b[1], -b[2], -b[3]]; }
    if (d > 0.9995) { const r = [lerp(a[0], bb[0], t), lerp(a[1], bb[1], t), lerp(a[2], bb[2], t), lerp(a[3], bb[3], t)]; const l = Math.hypot(r[0], r[1], r[2], r[3]); return r.map((v) => v / l); }
    const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
    return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
  }
  function qBasis(a, b, c) {
    const m00 = a[0], m10 = a[1], m20 = a[2], m01 = b[0], m11 = b[1], m21 = b[2], m02 = c[0], m12 = c[1], m22 = c[2];
    const tr = m00 + m11 + m22;
    let q;
    if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / S, (m02 - m20) / S, (m10 - m01) / S, 0.25 * S]; }
    else if (m00 > m11 && m00 > m22) { const S = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * S, (m01 + m10) / S, (m02 + m20) / S, (m21 - m12) / S]; }
    else if (m11 > m22) { const S = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / S, 0.25 * S, (m12 + m21) / S, (m02 - m20) / S]; }
    else { const S = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / S, (m12 + m21) / S, 0.25 * S, (m10 - m01) / S]; }
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  }
  // frames: local (x, y, z) -> o + a x + b y + c z; a, b, c orthogonal with length m
  function fPt(F, x, y, z) {
    return [F.o[0] + F.a[0] * x + F.b[0] * y + F.c[0] * z, F.o[1] + F.a[1] * x + F.b[1] * y + F.c[1] * z, F.o[2] + F.a[2] * x + F.b[2] * y + F.c[2] * z];
  }
  function fVec(F, x, y, z) {
    return [F.a[0] * x + F.b[0] * y + F.c[0] * z, F.a[1] * x + F.b[1] * y + F.c[1] * z, F.a[2] * x + F.b[2] * y + F.c[2] * z];
  }
  function fMul(P, L) {
    const lm = L.m == null ? 1 : L.m;
    return { o: fPt(P, L.o[0], L.o[1], L.o[2]), a: fVec(P, L.a[0], L.a[1], L.a[2]), b: fVec(P, L.b[0], L.b[1], L.b[2]), c: fVec(P, L.c[0], L.c[1], L.c[2]), m: (P.m == null ? 1 : P.m) * lm };
  }
  function fInv(F, p) {
    const d = vsub(p, F.o), m2 = (F.m || 1) * (F.m || 1);
    return [vdot(d, F.a) / m2, vdot(d, F.b) / m2, vdot(d, F.c) / m2];
  }
  function fAxis(o, dir, up, m) {
    const a = vnorm(dir), b = vortho(up, a), c = vcross(a, b);
    return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m };
  }
  const fT = (x, y, z) => ({ o: [x, y, z], a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1], m: 1 });
  function fRZ(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [c, s, 0], b: [-s, c, 0], c: [0, 0, 1], m: 1 }; }
  function fRX(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [1, 0, 0], b: [0, c, s], c: [0, -s, c], m: 1 }; }
  function frameFU(o, F, U, m) { const b = vnorm(U), a = vortho(F, b), c = vcross(a, b); return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m }; }
  function ik3(S, T, L1, L2, pole) {
    let d = vsub(T, S), dist = vlen(d) || 1e-3;
    const dn = vmul(d, 1 / dist);
    dist = clamp(dist, Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3);
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const p = vortho(pole, dn);
    return { knee: vmad(vmad(S, dn, a), p, hh), end: vmad(S, dn, dist) };
  }

  // ---- the camera (:247-278): its views' defaults (its light vectors, for shading only, left out) ----
  const ELEV = 0.17, CAMD = 16;
  function makeCam(ox, oy, k) {
    const e = ELEV, yaw = 0;
    const cam = { ox, oy, k, e, ce: Math.cos(e), se: Math.sin(e), D: CAMD, yaw, cw: Math.cos(yaw), sw: Math.sin(yaw) };
    cam.V = [-cam.sw * cam.ce, cam.se, cam.cw * cam.ce];      // unit vector toward the camera (world)
    return cam;
  }
  function proj(cam, x, y, z, out, i) {
    const X = x * cam.cw + z * cam.sw, Z = -x * cam.sw + z * cam.cw;
    const vy = y * cam.ce - Z * cam.se, vz = y * cam.se + Z * cam.ce, f = cam.D / Math.max(0.6, cam.D - vz);
    out[i] = cam.ox + X * f * cam.k; out[i + 1] = cam.oy - vy * f * cam.k;
    return vz;
  }
  function P2(cam, p) { const o = [0, 0]; proj(cam, p[0], p[1], p[2], o, 0); return o; }
  function vzOf(cam, p) { const Z = -p[0] * cam.sw + p[2] * cam.cw; return p[1] * cam.se + Z * cam.ce; }
  function fOf(cam, p) { return cam.D / Math.max(0.6, cam.D - vzOf(cam, p)); }
  function unproject(cam, sx, sy, z) {
    let y = (cam.oy - sy) / cam.k, x = (sx - cam.ox) / cam.k;
    for (let i = 0; i < 8; i++) {
      const f = cam.D / (cam.D - (y * cam.se + z * cam.ce));
      y = ((cam.oy - sy) / (cam.k * f) + z * cam.se) / cam.ce; x = (sx - cam.ox) / (cam.k * f);
    }
    return [x, y, z];
  }

  // ---- the rig: the pose's numbers and the anchors of its parts (:613-733, 741-918, 936-981) ----
  // Only what places the body, the claws, the tails, the back plates and the
  // core: the legs and the paint are the drawing's. Only the bones read the
  // damage stage (which plates are there, bonesOf): the parts and the core
  // stand where they stand at every stage.
  const TAILL = [0.4, 0.41, 0.42, 0.44, 0.46];
  const BOSS = { bodyY: 0.6, tailN: 5, tailL: TAILL, tailBase: [-1.08, 0.08], coreP: [-0.92, 0.2], coreR: 0.17, plates: [-0.8, -0.42, -0.04, 0.33], plateY: 0.19 };   // SPEC.boss (:672-678)
  const TAIL = { rest: [120, 104, -26], cock: [126, 134, -34], whip: [104, 80, -20], high: [100, 32, -12], fall: [128, 120, -30] };
  const CLAW = {
    rest: { h: [1.44, -0.04, 0.62], d: [1, -0.06, -0.28], roll: 0 },
    guard: { h: [1.32, 0.42, 0.68], d: [0.85, 0.42, -0.25], roll: 0.15 },
    spread: { h: [1.2, 0.8, 1.06], d: [0.42, 0.62, 0.72], roll: 0.6 },
    thrust: { h: [1.86, 0.02, 0.48], d: [1, -0.02, -0.04], roll: 0 },
    present: { h: [1.56, 0.44, 1.0], d: [0.86, 0.16, 0.5], roll: 0.25 },
  };
  const mixT = (A, B, k) => [lerp(A[0], B[0], k), lerp(A[1], B[1], k), lerp(A[2], B[2], k)];
  const vlerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  function mixClaw(P, k, w) {
    if (w <= 0) return P;
    const Q = CLAW[k];
    return { h: vlerp(P.h, Q.h, w), d: vlerp(P.d, Q.d, w), roll: lerp(P.roll, Q.roll, w) };
  }
  // poseOf (:694-731): act + extras -> numbers
  function poseOf(s, t, red) {
    const act = s.act || 'idle', A = red ? 0.45 : 1;
    const P = {
      dy: 0.016 * Math.sin(t * 2.1) * A, pitch: (+s.pitch || 0), roll: (+s.roll || 0), crouch: c01(+s.crouch || 0),
      tail: TAIL.rest.slice(), lam: 0.12 * Math.sin(t * 0.8) * A, open: [0, 0], guard: 0, spread: 0, thrust: 0,
      rear: c01(+s.rear || 0), fly: act === 'fly', plateOpen: c01(+s.plateOpen || 0), aim: s.aim || null,
      aimK: s.aimK == null ? (s.aim || s.aim2 ? 1 : 0) : c01(s.aimK), split: c01(+s.split || 0), aim2: s.aim2 || null,
      present: c01(+s.present || 0),
    };
    P.tail[0] += 3 * Math.sin(t * 1.4) * A; P.tail[1] += 5 * Math.sin(t * 1.4 + 0.6) * A;
    for (let k = 0; k < 2; k++) {
      const ph = frac(t / 3.7 + k * 0.41);
      const snap = red ? 0 : ph < 0.07 ? sm(ph / 0.025) * (1 - sm((ph - 0.035) / 0.035)) : 0;
      P.open[k] = 0.16 + 0.09 * Math.sin(t * 1.3 + k * 2) * A + 0.55 * snap;
    }
    if (act === 'move') P.guard = 0.3;
    if (act === 'attack') {
      const a = c01(typeof s.atk === 'number' ? s.atk : frac(t / 1.8));
      const cock = a < 0.55 ? sm(a / 0.55) : a < 0.68 ? 1 - sm((a - 0.55) / 0.13) : 0;
      const whip = a < 0.55 ? 0 : a < 0.68 ? sm((a - 0.55) / 0.13) : 1 - sm((a - 0.68) / 0.32);
      P.tail = mixT(mixT(P.tail, TAIL.cock, cock), TAIL.whip, whip);
      P.pitch += -0.06 * whip + 0.04 * cock; P.guard = Math.max(P.guard, 0.55 * cock); P.thrust = 0.2 * whip;
    }
    let rear = P.rear;
    if (act === 'special') rear = Math.max(rear, 1);
    if (rear > 0) {
      P.pitch += 0.3 * rear; P.dy += 0.08 * rear; P.spread = Math.max(P.spread, rear);
      P.tail = mixT(P.tail, TAIL.high, rear); P.open = P.open.map((o) => lerp(o, 0.8, rear));
    }
    if (P.fly) { P.spread = Math.max(P.spread, 0.75); P.tail = mixT(P.tail, TAIL.fall, 0.6); }
    if (s.spread != null) P.spread = c01(+s.spread);
    if (s.guard != null) P.guard = c01(+s.guard);
    if (s.thrust != null) P.thrust = c01(+s.thrust);
    if (s.open != null) { const o = Array.isArray(s.open) ? s.open : [s.open, s.open]; P.open = [c01(+o[0]), c01(+o[1])]; }
    if (Array.isArray(s.tail)) P.tail = s.tail.slice(0, 3);
    if (s.lam != null) P.lam = +s.lam;
    P.dy -= 0.15 * P.crouch;
    return P;
  }
  // addTail (:936-981) without its meshes: the tail's root and the stinger's point
  function tailOf(B, P, zoff, lam, m, which, t, roll) {
    const n = BOSS.tailN, TL = BOSS.tailL;
    const cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
    const rx = (v) => [v[0], v[1] * cr - v[2] * sr, v[1] * sr + v[2] * cr];
    let a0 = P.tail[0], C = P.tail[1], d = P.tail[2];
    let lamA = lam;
    const aimP = P.aim2 ? P.aim2[which] || P.aim2[0] : P.aim;
    if (aimP && P.aimK > 0) {
      const base = fPt(B, BOSS.tailBase[0], BOSS.tailBase[1] + 0.9, zoff);
      const loc = fInv(B, aimP), b0 = fInv(B, base);
      const dx = loc[0] - b0[0], dy = loc[1] - b0[1], dz = loc[2] - b0[2];
      const la = clamp(Math.atan2(-dz, Math.abs(dx) + 0.6), -0.7, 0.7);
      const phi = clamp(Math.atan2(dy, dx * Math.cos(la) - dz * Math.sin(la)) / DEG, -50, 115);
      const aimT = [112, 112 - (phi + 85), -20];
      a0 = lerp(a0, aimT[0], P.aimK); C = lerp(C, aimT[1], P.aimK); d = lerp(d, aimT[2], P.aimK); lamA = lerp(lam, la, P.aimK);
    }
    let p = [BOSS.tailBase[0], BOSS.tailBase[1], zoff], root = null, tip = null;
    const segs = [];
    for (let i = 0; i <= n; i++) {
      const th = (i < n ? a0 - (C * i) / (n - 1) : a0 - C + d) * DEG;
      // the module's sway factor (1 - 0.6 * (st === 0 ? 0 : 0)) is 1 at every damage stage
      const la = lamA * (0.4 + (0.6 * i) / n) + 0.05 * Math.sin(t * 1.7 - i * 0.6);
      const ct = Math.cos(th), sn = Math.sin(th), cl = Math.cos(la), sl = Math.sin(la);
      const dirL = rx([ct * cl, sn, -ct * sl]), upL = rx([-sn * cl, ct, sn * sl]);
      const pw = fPt(B, p[0], p[1], p[2]), F = fAxis(pw, fVec(B, dirL[0], dirL[1], dirL[2]), fVec(B, upL[0], upL[1], upL[2]), m);
      segs.push(F);
      if (i === 0) root = F.o;
      if (i < n) p = vadd(p, vmul(dirL, TL[i]));
      else {
        const thb = th - 65 * DEG, cb = Math.cos(thb), sb = Math.sin(thb);
        const bd = rx([cb * cl, sb, -cb * sl]), bu = rx([-sb * cl, cb, sb * sl]);
        const bF = fAxis(fPt(F, 0.4, -0.05, 0), fVec(B, bd[0], bd[1], bd[2]), fVec(B, bu[0], bu[1], bu[2]), m);
        tip = fPt(bF, 0.3, -0.05, 0);
      }
    }
    return { root, tip, segs };
  }
  // buildRig (:741-918): the root frame, the body frame, each claw's shoulder
  // and fixed finger tip, each tail's root and stinger, the core on screen;
  // and the frames the bones are queued in (bonesOf): each claw's arm1, arm2,
  // hand and finger frames, each tail's segment and telson frames, the pose
  // numbers P and its clock t.
  function rig(s, cam) {
    const t = isFinite(s.t) ? +s.t : 0;
    const m = sizeMul(s.size) * (s.megaScale > 0 ? +s.megaScale : 1);   // SPEC.boss.scale 1, no s.scale
    const root = frameFU(s.root.o, s.root.F, s.root.U, m);
    const P = poseOf(s, t, false);
    const mega = !!s.mega;
    let B = fMul(root, fT(-0.45, BOSS.bodyY + P.dy, 0));
    B = fMul(B, fRZ(0, 0, 0, P.pitch)); B = fMul(B, fT(0.45, 0, 0)); B = fMul(B, fRX(0, 0, 0, P.roll));
    const claws = [];
    for (let sd = 0; sd < 2; sd++) {
      const sg = sd ? -1 : 1;
      let C = CLAW.rest;
      C = mixClaw(C, 'guard', P.guard); C = mixClaw(C, 'thrust', P.thrust); C = mixClaw(C, 'spread', P.spread); C = mixClaw(C, 'present', P.present);
      const sh = fPt(B, 0.95, -0.03, sg * 0.3), hand = fPt(B, C.h[0], C.h[1], sg * C.h[2]);
      const pole = vnorm(fVec(B, -0.3, 0.75, sg * 0.75));
      const K = ik3(sh, hand, 0.55 * m, 0.5 * m, pole);
      const dW = vnorm(fVec(B, C.d[0], C.d[1], sg * C.d[2]));
      const bu = vnorm(fVec(B, 0, 1, 0)), bc = vnorm(fVec(B, 0, 0, 1));
      const upH = vnorm(vadd(vmul(bu, Math.cos(C.roll)), vmul(bc, sg * Math.sin(C.roll))));
      const H = fAxis(K.end, dW, upH, m);
      const fFx = fMul(H, fRZ(0.57, 0.09, 0, 0.05 - 0.08 * P.open[sd])), fMv = fMul(H, fRZ(0.54, -0.1, 0, -0.85 * P.open[sd]));
      const arm1 = fAxis(sh, vsub(K.knee, sh), pole, m), arm2 = fAxis(K.knee, vsub(K.end, K.knee), pole, m);
      claws.push({ sh, tip: fPt(fFx, 0.55, -0.1, 0), arm1, arm2, hand: H, fingerF: fFx, fingerM: fMv });
    }
    const tails = [];
    const nT = mega || P.split > 0 ? 2 : 1;
    for (let k = 0; k < nT; k++) {
      const spl = mega ? 1 : P.split, zoff = (k ? -0.2 : 0.2) * spl, lamOff = (k ? -0.22 : 0.22) * spl, roll = (k ? -0.42 : 0.42) * spl;
      const lamK = k ? -P.lam * 0.8 + 0.05 * Math.sin(t * 1.1) : P.lam;
      tails.push(tailOf(B, P, zoff, lamOff + lamK, m, k, t, roll));
    }
    const coreW = fMul(B, fT(BOSS.coreP[0], BOSS.coreP[1], 0)).o, cS = P2(cam, coreW);
    return { root, B, claws, tails, P, t, core: { x: cS[0], y: cS[1], r: BOSS.coreR * m * cam.k * fOf(cam, coreW) * 1.15 } };
  }

  // ---- the world frame: the views' camera and floor (makeW :2700-2708) at 12,000 x 5,520 ----
  const G = (x) => { const v = +groundY01(ARENA, clamp(x / FW, 0, 1)); return v <= 1.5 ? v * FH : v; };
  const CAM = makeCam(FW * 0.5, G(FW * 0.5), U * BK);
  const fl = (x01, z) => { const sx = clamp(x01, 0, 1) * FW; const p = unproject(CAM, sx, G(sx), 0); return [p[0], p[1], z || 0]; };
  const x01Of = (x) => (x - WB_FX) / FW;

  // ---- the cave: the Geode's outline (arenas.js :141-146, 171-172, 2571-2613) ----
  const CAVE = (() => {
    const clamp01 = c01;
    const fract = (x) => x - Math.floor(x);
    const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
    function vnoise(x, seed) { const i = Math.floor(x), f = x - i; const a = hash(i + seed * 1013), b = hash(i + 1 + seed * 1013); return a + (b - a) * f * f * (3 - 2 * f); }
    function fbm(x, seed, oct) { let s = 0, amp = 0.5, fr = 1, n = 0; for (let k = 0; k < (oct || 3); k++) { s += amp * vnoise(x * fr, seed + k * 7.3); n += amp; amp *= 0.5; fr *= 2.03; } return s / n; }
    const AR = 2.162, FOOT = 0.665;
    const caveRaw = (s) => {
      const ph = Math.PI * (1 - s), c = Math.cos(ph), sn = Math.sin(ph);
      const j = (fbm(s * 23 + 3, 57) - 0.5) * 0.014 * Math.min(1, s * 12, (1 - s) * 12);
      return [0.5 + 0.415 * Math.sign(c) * Math.pow(Math.abs(c), 0.62) + j * Math.sign(c) * Math.abs(c) * 0.5,
        FOOT - 0.59 * Math.pow(Math.abs(sn), 0.62) - j * Math.abs(sn)];
    };
    const M = 1200, raw = [], cum = [0];
    for (let i = 0; i <= M; i++) raw.push(caveRaw(i / M));
    for (let i = 1; i <= M; i++) cum.push(cum[i - 1] + Math.hypot((raw[i][0] - raw[i - 1][0]) * AR, raw[i][1] - raw[i - 1][1]));
    const tot = cum[M], out = [];
    for (let j = 0, i = 0; j <= 120; j++) {
      const L = (j / 120) * tot; while (i < M - 1 && cum[i + 1] < L) i++;
      const q = clamp01((L - cum[i]) / (cum[i + 1] - cum[i] || 1));
      out.push([lerp(raw[i][0], raw[i + 1][0], q), lerp(raw[i][1], raw[i + 1][1], q)]);
    }
    const pt = (s) => { const f = clamp01(s) * 120, i = Math.min(119, Math.floor(f)), q = f - i; return [lerp(out[i][0], out[i + 1][0], q), lerp(out[i][1], out[i + 1][1], q)]; };
    const tan = (s, sx, sy) => { const a = pt(s - 0.006), b = pt(s + 0.006); const tx = (b[0] - a[0]) * sx, ty = (b[1] - a[1]) * sy, l = Math.hypot(tx, ty) || 1; return [tx / l, ty / l]; };
    return { atPx(s, w, h) { const p = pt(s), t = tan(s, w, h); return { x: p[0] * w, y: p[1] * h, ang: Math.atan2(t[1], t[0]), nx: -t[1], ny: t[0] }; } };
  })();
  // caveOf (:1676-1702): root keys on the rock, at depth ZW behind the play plane
  const ZW = -7;
  const UP = [0, 1, 0];
  const cv = (() => {
    const atPx = (s) => CAVE.atPx(clamp(s, 0, 1), FW, FH);
    const roofS = (x01) => { let lo = 0.2, hi = 0.8; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (atPx(m).x / FW < x01) lo = m; else hi = m; } return (lo + hi) / 2; };
    const inset = FH * 0.05;
    const key = (t, s, dir, extra, ins) => {
      const a = atPx(s), b = atPx(s + 0.01 * dir), c = atPx(s - 0.01 * dir), d = inset * (ins > 0 ? ins : 1);
      const p = unproject(CAM, a.x + a.nx * d, a.y + a.ny * d, ZW);
      const F = [b.x - c.x, -(b.y - c.y), 0];
      return Object.assign({ t, p, F, U: vnorm([a.nx, -a.ny, 0.65]) }, extra || {});
    };
    const foot = (t, side, extra) => {
      const a = atPx(side < 0 ? 0.004 : 0.996);
      return Object.assign({ t, p: unproject(CAM, a.x - side * FW * 0.03, a.y, ZW), U: UP }, extra || {});
    };
    return { roofS, key, foot };
  })();
  const zBack = (p) => p[2] < -0.8;
  const hazeAt = (p) => clamp(-p[2] / -ZW, 0, 1) * 0.16;

  // makePath (:1241-1272): keyframed root paths {t, p, F, U, stop, ease, fall}, periodic in P
  function makePath(keys, P) {
    const K = keys.map((k) => {
      const U = vnorm(k.U || [0, 1, 0]), a = vortho(k.F || [1, 0, 0], U), c = vcross(a, U);
      return Object.assign({}, k, { q: qBasis(a, U, c) });
    });
    const n = K.length;
    const at = (i) => { const j = ((i % n) + n) % n, wr = Math.floor(i / n); return { k: K[j], t: K[j].t + wr * P }; };
    const vel = (i) => {
      const c = at(i);
      if (c.k.stop) return [0, 0, 0];
      const a = at(i - 1), b = at(i + 1);
      return vmul(vsub(b.k.p, a.k.p), 1 / Math.max(1e-3, b.t - a.t));
    };
    const V = K.map((_, i) => vel(i));
    return function (tau) {
      const t = wrap(tau, P);
      let i = n - 1;
      for (let j = 0; j < n; j++) if (K[j].t <= t) i = j;
      const A = K[i], j2 = (i + 1) % n, Bk = K[j2], tB = j2 === 0 ? Bk.t + P : Bk.t, tA = A.t;
      const dt = Math.max(1e-3, tB - tA), k = c01((t - tA) / dt);
      let o;
      if (Bk.fall) {
        o = [lerp(A.p[0], Bk.p[0], k), lerp(A.p[1], Bk.p[1], eIn(k * 0.9 + 0.1 * k * k)), lerp(A.p[2], Bk.p[2], k)];
      } else {
        const h00 = 2 * k * k * k - 3 * k * k + 1, h10 = k * k * k - 2 * k * k + k, h01 = -2 * k * k * k + 3 * k * k, h11 = k * k * k - k * k;
        const va = A.fall ? [0, 0, 0] : V[i], vb = V[j2];
        o = [0, 1, 2].map((c) => h00 * A.p[c] + h10 * dt * va[c] + h01 * Bk.p[c] + h11 * dt * vb[c]);
      }
      const q = qSlerp(A.q, Bk.q, Bk.ease ? sm(k) : k);
      return { o, F: qRot(q, [1, 0, 0]), U: qRot(q, [0, 1, 0]) };
    };
  }

  // ---- the views ----
  const YL = Math.PI - 0.3, YR = 0.3;
  const yawF = (y) => [Math.cos(y), 0, Math.sin(y)];
  const HOME = fl(0.5, 0);
  // viewP1 (:1625-1652): the floor fight, turning to face each side
  const p1Yaw = (t) => { t = wrap(t, 12); return t < 3.6 ? YL : t < 5.4 ? lerp(YL, YR, eIO((t - 3.6) / 1.8)) : t < 8.6 ? YR : t < 10.4 ? lerp(YR, YL - TAU, eIO((t - 8.6) / 1.8)) : YL; };
  // viewP1's state without its Shard Volleys (held as stands): the claw snap
  function p1Idle(lt) {
    const s = { act: 'idle' };
    const sn = lt - 5.4;
    if (sn > 0 && sn < 0.9) { s.rear = 0.3 * bump(sn, 0, 0.9); const o2 = 0.15 + 0.8 * Math.abs(Math.sin(sn * Math.PI * 2.2)); s.open = [o2, o2]; }
    return s;
  }
  // viewP2 (:1707-1765): the 18 s wall crawl, up the left wall, across the roof, down the right wall
  const sL = cv.roofS(0.4), sM = 0.5, sR = cv.roofS(0.61);
  const P2_PATH = makePath([
    { t: 0, p: fl(0.5, 0), F: [-1, 0, -0.3], U: UP },
    { t: 1.5, p: fl(0.32, -2.6), F: [-1, 0, -0.65], U: UP },
    cv.foot(3.0, -1, { F: [-1, 0, -0.25] }),
    cv.key(3.5, 0.05, 1, { ease: true }),
    cv.key(4.5, 0.2, 1),
    cv.key(5.1, 0.29, 1),
    cv.key(5.6, sL - 0.03, 1),
    cv.key(6.0, sL, 1, { stop: true, ease: true }),
    cv.key(7.95, sL, 1, { stop: true }),
    cv.key(8.7, sM, 1, { stop: true, ease: true }),
    cv.key(9.9, sM, 1, { stop: true }),
    cv.key(10.5, sR, 1, { stop: true, ease: true }),
    cv.key(12.55, sR, 1, { stop: true }),
    cv.key(13.1, 0.71, 1),
    cv.key(13.6, 0.78, 1),
    cv.key(14.4, 0.88, 1),
    cv.key(15.0, 0.95, 1),
    cv.foot(15.5, 1, { F: [-0.6, 0, 0.8], ease: true }),
    { t: 16.9, p: fl(0.68, -2.6), F: [-1, 0, 0.65], U: UP },
  ], 18);
  const P2_LAS = [{ m0: 5.95, b0: 7.45, x0: 0.04, x1: 0.34 }, { m0: 10.55, b0: 12.05, x0: 0.96, x1: 0.66 }];
  // viewP2's state without its Stinger Lasers (held as stands): the walk and the claw spread as it
  // lowers its Scorplings (not a weapon of the boss's: the fight's minions come on their own)
  function p2Idle(lt, r) {
    const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o) };
    for (const L of P2_LAS) { const a = lt - L.m0; if (a > -0.1 && a < 2.4) s.act = 'idle'; }
    if (lt > 8.7 && lt < 9.9) { s.act = 'idle'; s.spread = 0.5 * bump(lt, 8.7, 9.9); }
    return s;
  }
  // viewP3 (:1852-1905): the Ceiling Drop. Its loop, from a landing at L
  // (the home spot in the art): the recovery (0-1.6, the plate open), the
  // turn, the walk to the left wall, the climb, a stand at sV (6.3-7.7: the
  // art's Shard Volley from the roof, held), the walk to the crown, the hang
  // (8.6-11.0), the fall (11.0-11.5). With no record it hangs on (it never
  // drops on its own); a Ceiling Drop's record lays the hang and the fall.
  const sT = 0.5, sV = cv.roofS(0.4), FR = [1, 0, 0.3];
  const topK = cv.key(8.6, sT, 1, { stop: true, ease: true }, 1.6);
  const arcK = (k, arc) => Object.assign(k, { arc });
  function p3Seq(cache, L) {
    const id = L.join(',');
    let S = cache.get(id);
    if (S) return S;
    const top = topK.p, mid = [lerp(top[0], L[0], 0.5), lerp(top[1], L[1], 0.4), lerp(top[2], L[2], 0.5)];
    const keys = [
      arcK({ t: 0, p: L, F: FR, U: UP, stop: true }, -1),
      arcK({ t: 1.6, p: L, F: FR, U: UP, stop: true }, -1),
      arcK({ t: 1.9, p: L, F: [0.2, 0, 1], U: UP, stop: true, ease: true }, -1),
      arcK({ t: 2.2, p: L, F: [-1, 0, -0.35], U: UP, stop: true, ease: true }, -1),
      arcK({ t: 3.3, p: fl(0.3, -3.2), F: [-1, 0, -0.6], U: UP }, -1),
      arcK(cv.foot(4.4, -1, { F: [-1, 0, -0.25] }), 0),
      arcK(cv.key(4.8, 0.05, 1, { ease: true }), 0.05),
      arcK(cv.key(5.5, 0.2, 1), 0.2),
      arcK(cv.key(6.0, 0.29, 1), 0.29),
      arcK(cv.key(6.3, sV, 1, { stop: true, ease: true }), sV),
      arcK(cv.key(7.7, sV, 1, { stop: true }), sV),
      arcK(Object.assign({}, topK), sT),
      arcK(Object.assign({}, topK, { t: 11.0 }), sT),
      { t: 11.25, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true },
      { t: 11.5, p: L, F: FR, U: UP, fall: true, stop: true },
    ];
    S = { keys, path: makePath(keys, 12) };
    cache.set(id, S);
    return S;
  }
  const P3_START = 2.2;     // the phase's own start: the turn done, facing the left wall (the plate shut)
  const P3_AFTER = 1.9;     // after a landing, the plate shut again: the drop's own recovery ends here
  const seqRoot = (S, tau) => S.path(Math.min(tau, 8.6));
  // viewP3's state (tau from -0.5, a landing at 11.5 of the loop before); from 8.6 it hangs on
  function p3Idle(tau, r) {
    const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o) };
    if (tau >= 8.6) return Object.assign(s, { act: 'idle', plateOpen: 0, open: [0.3 + 0.5 * Math.abs(Math.sin(tau * 9)), 0.3 + 0.5 * Math.abs(Math.cos(tau * 8))], spread: 0.3 });
    const lt = tau < 0 ? tau + 12 : tau;
    s.back = zBack(r.o) && !(lt >= 11.0 && lt < 11.5);
    s.plateOpen = lt < 1.6 ? 1 : lt < 1.9 ? 1 - sm((lt - 1.6) / 0.3) : lt > 11.7 ? sm((lt - 11.7) / 0.3) : 0;
    if (lt < 1.6 || lt > 11.5) { s.act = 'idle'; s.crouch = lt > 11.5 ? 0.9 * bump(lt, 11.45, 12.4) : 0.5 * Math.max(0, 1 - lt / 1.2); }
    const a = (lt - 6.3) / 1.4;
    if (a >= 0 && a <= 1) s.act = 'idle';
    return s;
  }
  // viewMega (:2021-2051): TWINSTING on the home spot, turning to face each side
  const ML = Math.PI - 0.55, MR = 0.55;
  const megaYaw = (t) => { t = wrap(t, 12); return t < 3.6 ? ML : t < 5.4 ? lerp(ML, MR, eIO((t - 3.6) / 1.8)) : t < 8.2 ? MR : t < 10 ? lerp(MR, ML - TAU, eIO((t - 8.2) / 1.8)) : ML; };
  const VIEW = {
    p1: { P: 12, gaitHz: 2.5, root: (lt) => ({ o: HOME, F: yawF(p1Yaw(lt)), U: UP }), idle: (lt) => p1Idle(lt) },
    p2: { P: 18, gaitHz: 5, root: (lt) => P2_PATH(lt), idle: (lt, r) => p2Idle(lt, r) },
    p3: { gaitHz: 5 },
    mega: { P: 12, gaitHz: 2.5, root: (lt) => ({ o: HOME, F: yawF(megaYaw(lt)), U: UP }), idle: () => ({ act: 'idle' }) },
  };
  const HOME_SEQ = p3Seq(new Map(), HOME);
  const STANCE = { p1: () => VIEW.p1.root(0), p2: () => P2_PATH(0), p3: () => seqRoot(HOME_SEQ, P3_START), mega: () => VIEW.mega.root(0) };

  // ---- the attacks ------------------------------------------------------------------------------
  const WEAPONS = { shard_volley: 'volley', stinger_laser: 'laser', ceiling_drop: 'drop', twin_stinger_beams: 'beams', claw_mortar: 'mortar' };
  // The thrown attacks move the tail or the claws only (in MOVES, C9-F10). Each
  // beat in art seconds from its start: span to the impact, len its own
  // length, on(el) while it shows, fields(el, o) what it sets.
  const BEATS = {
    // Shard Volley (viewP1 :1648-1649 from 1.6, its strip from 2.05, :1659): the tail cocks and whips
    volley: { span: 1.95, len: 1.8, on: (el) => el >= 0 && el <= 1.8, fields: (el) => ({ act: 'attack', atk: el / 1.8 }) },
    // and from the roof in phase 3, quicker (viewP3 :1896-1897 from 6.3, its strip from 6.5, :1913)
    volleyP3: { span: 1.7, len: 1.4, on: (el) => el >= 0 && el <= 1.4, fields: (el) => ({ act: 'attack', atk: el / 1.4 }) },
    // Stinger Laser (viewP2 :1752-1761): from 0.1 s before its red line (m0) to the beam 1.5 s after
    // it (b0), sweeping the line from x0 to x1 in 0.5 s
    laser: {
      span: 1.6, len: 2.5, on: (el) => el > 0 && el < 2.5,
      fields: (el, o) => {
        const k = c01((el - 1.6) / 0.5);
        return { act: 'idle', aim: fl(lerp(o.x0, o.x1, k), 0), aimK: sm((el - 0.1) / 0.45) * (1 - sm((el - 2.1) / 0.4)), charge: c01((el - 1.0) / 0.6) * (el < 2.1 ? 1 : 0), open: [0.6, 0.6] };
      },
    },
    // Twin Stinger Beams (viewMega :2044-2049): both stingers, the two lines swept in 0.8 s
    beams: {
      span: 1.6, len: 2.7, on: (el) => el > 0 && el < 2.7,
      fields: (el, o) => {
        const k = c01((el - 1.6) / 0.8);
        return { aim2: o.lines.map((L) => fl(lerp(L[0], L[1], k), 0)), aimK: sm((el - 0.1) / 0.45) * (1 - sm((el - 2.4) / 0.3)), charge: c01((el - 1.0) / 0.6) * (el < 2.4 ? 1 : 0) };
      },
    },
    // Claw Mortar (viewMega :2050-2051, the first shell landing at 7.35, :2059): the claw cannons rise
    mortar: { span: 1.95, len: 1.4, on: (el) => el > 0 && el < 1.4, fields: (el) => ({ guard: 0.6 * bump(el, 0, 1.4) }) },
  };
  const THROWN = ['volley', 'laser', 'beams', 'mortar'];

  // The Ceiling Drop's hang, over the record's circle (DERIVED: the art hangs
  // at the crown, arc 0.5, over its circle at the home spot): the crown moved
  // along the roof by the circle's offset, so a circle at 0.5 hangs it at
  // the crown exactly; a circle beyond the roof's reach (x under 0.16 or over
  // 0.84) hangs it at the roof's end, and it falls on a slant.
  const R05 = cv.roofS(0.5);
  const hangArc = (x01) => sT + cv.roofS(x01) - R05;
  // the climb's own pace up the wall (viewP3 :1868-1869), in arc per art second
  const PACE = (0.2 - 0.05) / (5.5 - 4.8);
  // where along the cave the loop is at tau (-1 on the floor)
  function arcOf(S, tau) {
    if (tau >= 8.6) return sT;
    const K = S.keys;
    if (tau < K[5].t) return -1;
    for (let i = 5; i < 11; i++) if (tau < K[i + 1].t) return lerp(K[i].arc, K[i + 1].arc, (tau - K[i].t) / (K[i + 1].t - K[i].t));
    return sT;
  }

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts:
  //   stand  {g0, view, root}                the entrance, the merge
  //   loop   {g0, view, tau0, seq?}          the view's loop from art time tau0 (phase 3: from a landing)
  //   move   {g0, g1, view, path, fall}      a phase change's transition
  //   drop   {g0, gi, a0, sigma, path, ...}  a Ceiling Drop: the way to the hang, the hang, the fall
  // and the thrown attacks' beats over a loop or a phase change's move that was already running
  // when they began, and on over a phase change's move and the loop after it (lastOverlay).
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const endAt = R.end ? R.end.at : Infinity;
    const ctx = { runs, overlays, startAt, endAt, seqs: new Map([[HOME.join(','), HOME_SEQ]]) };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1', root: STANCE.p1() });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', tau0: 0 });
    // the events (the framework's recordEvents; a Scorpling's bolt is left out); at one moment the
    // Ceiling Drop before a thrown attack
    const ev = recordEvents(R, WEAPONS, null, (w) => WEAPONS[w] === 'drop');
    // busy: until the body is free (a Ceiling Drop, a phase change's move, the merge); limbs: until
    // the tail and the claws are free (a Ceiling Drop or the merge; never a move, ruling C9-F11)
    let busy = -Infinity, limbs = -Infinity, view = 'p1', mega = false;
    const lastEnd = { volley: -Infinity, laser: -Infinity, beams: -Infinity, mortar: -Infinity };
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema
        // draws those 6 s, and the mega form then stands on the home spot
        const megaT0 = e.at + MERGE_MS;
        cut(runs, e.at);
        runs.push({ type: 'stand', g0: e.at, view: 'mega', root: STANCE.mega(), merge: true });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', tau0: 0 });
        busy = limbs = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;               // the mega form keeps its own loop
        const g0 = Math.max(e.at, busy), g1 = g0 + TRANSITION_MS;
        const st = stateAt(ctx, g0), ov0 = ovFrom(runs, g0);   // a thrown beat laid before it plays on over it
        cut(runs, g0);
        runs.push(Object.assign(moveRun(st, next, g0, g1), { ov0 }));
        runs.push(next === 'p3' ? { type: 'loop', g0: g1, view: 'p3', tau0: P3_START, seq: HOME_SEQ, ov0 } : { type: 'loop', g0: g1, view: next, tau0: 0, ov0 });
        busy = g1; view = next;
        continue;
      }
      const a = e.a, kind = WEAPONS[a.weapon];
      if (kind === 'drop') {
        // spec 3.0: the mega form never climbs, and a drop belongs to the cave
        // of phase 3; from when the body is free, landing on impactAt
        if (mega || view !== 'p3') continue;
        const g0 = Math.max(a.t0, busy);
        if (!(a.impactAt > g0)) continue;                  // no time left: it lands without the body
        const st = stateAt(ctx, g0);
        if (!st.seq) continue;                             // never: phase 3's body is always in its loop when free
        cut(runs, g0);
        const run = dropRun(ctx, a, g0, st);
        runs.push(run);
        runs.push({ type: 'loop', g0: run.gEnd, view: 'p3', tau0: P3_AFTER, seq: run.seq });
        busy = limbs = run.gEnd;
        continue;
      }
      // thrown from where it is: the tail or the claws only, while they are
      // free (over a phase change's move too, C9-F11), one at a time (the
      // first wins)
      if (a.t0 < limbs || !(a.impactAt > a.t0) || a.t0 < lastEnd[kind]) continue;
      const B = kind === 'volley' && view === 'p3' ? BEATS.volleyP3 : BEATS[kind];
      const sigma = B.span / ((a.impactAt - a.t0) / 1000);
      const gEnd = B.len <= B.span ? a.t0 + (B.len / sigma) * 1000 : a.impactAt + (B.len - B.span) * 1000;
      const o = { g0: a.t0, gi: a.impactAt, kind, B, sigma, gEnd };
      if (kind === 'laser') { o.x0 = x01Of(a.markers[0].x0); o.x1 = x01Of(a.markers[0].x1); }
      if (kind === 'beams') o.lines = [0, 1].map((i) => { const m = a.markers[Math.min(i, a.markers.length - 1)]; return [x01Of(m.x0), x01Of(m.x1)]; });
      overlays.push(o);
      lastEnd[kind] = gEnd;
    }
    return ctx;
  }
  // where a new run starts from: the root at g0 of the run it cuts, and in
  // phase 3's loop how far along it is
  function stateAt(ctx, g0) {
    const run = runAt(ctx.runs, g0);
    const st = { root: evalRun(ctx, run, g0).r };
    if (run.type === 'loop' && run.view === 'p3') { st.seq = run.seq; st.tau = run.tau0 + (g0 - run.g0) / 1000; }
    return st;
  }

  // A phase change (spec 3.0: 2 s, the boss's own transition move) to the
  // next view's stance: on the floor, one eased walk and turn; on the wall
  // or the roof (DERIVED: the art never leaves the cave but by a Ceiling
  // Drop), it holds 1.5 s, lets go and falls to it as the drop falls.
  function moveRun(st, next, g0, g1) {
    const to = STANCE[next](), R0 = st.root;
    const k0 = { t: 0, p: R0.o, F: R0.F, U: R0.U, stop: true };
    const run = { type: 'move', g0, g1, view: next, land: to.o };
    if (R0.U[1] >= 0.9) {
      run.fall = false;
      run.moving = vlen(vsub(to.o, R0.o)) > 1e-9;
      run.path = makePath([k0, { t: 2, p: to.o, F: to.F, U: to.U, stop: true, ease: true }], 3);
    } else {
      const mid = [lerp(R0.o[0], to.o[0], 0.5), lerp(R0.o[1], to.o[1], 0.4), lerp(R0.o[2], to.o[2], 0.5)];
      run.fall = true;
      run.path = makePath([Object.assign({}, k0, { ease: true }), Object.assign({}, k0, { t: 1.5, ease: true }),
        { t: 1.75, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true }, { t: 2, p: to.o, F: to.F, U: to.U, fall: true, stop: true }], 3);
    }
    return run;
  }

  // A Ceiling Drop (viewP3 :1865-1905, its circle :1913): from where phase
  // 3's loop has it, the way to the hang over the record's circle (DERIVED
  // where the art's route does not lead there: along the route the loop is
  // on, as far as the circle, then along the cave at the climb's pace), the
  // hang's last second (10.0-11.0), the half-roll fall onto the circle
  // (11.0-11.5), all time-scaled into [g0, impactAt]: the fall at its own
  // speed, 0.5 s, and the way and the hang into the time before it (when the
  // whole is under 1.5 s, the fall takes the last third of it), so a long way never
  // squeezes the approved fall into a blink; then its recovery as the
  // loop's own (the crouch, the plate swinging open, 11.5 -> 1.9 of the
  // next loop) at the art's speed, from where it landed. A circle away from
  // the home spot (DERIVED) moves the hang, the landing and the loop after
  // it there.
  function dropRun(ctx, a, g0, st) {
    const x = x01Of(a.markers[0].x), L = fl(x, 0), sh = hangArc(x);
    const S = st.seq, tau = st.tau, R0 = st.root;
    const keys = [{ t: 0, p: R0.o, F: R0.F, U: R0.U, stop: true }];
    let tH = 0, hk = keys[0], hang0 = 10.0;
    if (tau >= 8.6 && Math.abs(sh - sT) < 1e-12) hang0 = tau;     // hanging over the circle already: its claws snap on
    else {
      let last = { t: 0, arc: arcOf(S, tau) };
      if (sh > last.arc) {
        for (let i = 3; i <= 9; i++) {
          const k = S.keys[i];
          if (k.t > tau && k.arc < sh) { keys.push(Object.assign({}, k, { t: k.t - tau })); last = { t: k.t - tau, arc: k.arc }; }
        }
      }
      const dir = sh >= last.arc ? 1 : -1, dist = Math.abs(sh - last.arc), n = Math.max(1, Math.ceil(dist / 0.1 - 1e-9));
      for (let j = 1; j < n; j++) keys.push(cv.key(last.t + (dist * j) / n / PACE, last.arc + ((sh - last.arc) * j) / n, dir));
      tH = last.t + Math.max(dist / PACE, 0.05);
      hk = cv.key(tH, sh, dir, { stop: true, ease: true }, 1.6);
      keys.push(hk);
    }
    const top = hk.p, mid = [lerp(top[0], L[0], 0.5), lerp(top[1], L[1], 0.4), lerp(top[2], L[2], 0.5)];
    keys.push(Object.assign({}, hk, { t: tH + 1.0, stop: true, ease: true }));
    keys.push({ t: tH + 1.25, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true });
    keys.push({ t: tH + 1.5, p: L, F: FR, U: UP, fall: true, stop: true });
    const a0 = 10.0 - tH, gi = a.impactAt, gf = gi - Math.min(500, (gi - g0) / 3);
    return {
      type: 'drop', g0, gf, gi, a0, sigma: (11.0 - a0) / ((gf - g0) / 1000), sigmaF: 0.5 / ((gi - gf) / 1000), path: makePath(keys, tH + 3), hang0, land: L,
      gEnd: gi + (P3_AFTER + 0.5) * 1000, seq: p3Seq(ctx.seqs, L),
    };
  }

  // ---- evaluation: {r: the root, s: the pose's own fields, gaitHz} --------------------------------
  function overlayAt(ctx, run, t, kind) {
    const found = lastOverlay(ctx.overlays, run, t, kind);
    if (!found) return null;
    const el = t <= found.gi ? found.sigma * (t - found.g0) / 1000 : found.B.span + (t - found.gi) / 1000;
    return found.B.on(el) ? found.B.fields(el, found) : null;
  }
  // the thrown attacks' fields over a loop's or a move's own; a body falling
  // from the wall or the roof stays in the air (its act, and so its key)
  function thrownOver(ctx, run, t, s) {
    const fly = s.act === 'fly';
    for (const kind of THROWN) { const f = overlayAt(ctx, run, t, kind); if (f) Object.assign(s, f); }
    if (fly) s.act = 'fly';
    return s;
  }
  function evalRun(ctx, run, t) {
    if (run.type === 'stand') return { r: run.root, s: { act: 'idle' }, gaitHz: VIEW[run.view].gaitHz };
    if (run.type === 'move') {
      const k = 2 * c01((t - run.g0) / (run.g1 - run.g0)), r = run.path(k);
      const s = { act: run.fall ? (k < 1.5 ? 'idle' : 'fly') : run.moving ? 'move' : 'idle', haze: hazeAt(r.o), back: zBack(r.o) };
      if (run.fall && k >= 1.5) Object.assign(s, { back: false, shadowAt: [r.o[0], run.land[1], r.o[2]], shadowH: Math.max(0, r.o[1] - run.land[1]) });
      return { r, s: thrownOver(ctx, run, t, s), gaitHz: VIEW[run.view].gaitHz };
    }
    if (run.type === 'drop') {
      if (t >= run.gi) {
        const tau = -0.5 + (t - run.gi) / 1000, r = seqRoot(run.seq, tau);
        return { r, s: p3Idle(tau, r), gaitHz: VIEW.p3.gaitHz };
      }
      const lt = t < run.gf ? run.a0 + run.sigma * (t - run.g0) / 1000 : 11.0 + run.sigmaF * (t - run.gf) / 1000;
      const r = run.path(lt - run.a0);
      const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o), plateOpen: 0 };
      if (lt >= 11.0) Object.assign(s, { act: 'fly', back: false, shadowAt: [r.o[0], run.land[1], r.o[2]], shadowH: Math.max(0, r.o[1] - run.land[1]) });
      else if (lt >= 10.0) {
        const h = lt - 10.0 + run.hang0;
        Object.assign(s, { act: 'idle', open: [0.3 + 0.5 * Math.abs(Math.sin(h * 9)), 0.3 + 0.5 * Math.abs(Math.cos(h * 8))], spread: 0.3 });
      }
      return { r, s, gaitHz: VIEW.p3.gaitHz };
    }
    // a loop, with the thrown attacks over it
    let r, s;
    if (run.view === 'p3') {
      const tau = run.tau0 + (t - run.g0) / 1000;
      r = seqRoot(run.seq, tau); s = p3Idle(tau, r);
    } else {
      const V = VIEW[run.view], lt = wrap(run.tau0 + (t - run.g0) / 1000, V.P);
      r = V.root(lt); s = V.idle(lt, r);
    }
    return { r, s: thrownOver(ctx, run, t, s), gaitHz: VIEW[run.view].gaitHz };
  }

  // ---- the boss's answers -----------------------------------------------------------------------
  const copyRoot = (r) => ({ o: r.o.slice(), F: r.F.slice(), U: r.U.slice() });
  // The module-shaped pose: root, the root frame at this moment, and rootAt,
  // the root path as a pure function of the animation clock (the module's
  // gait plants the feet from it; it holds still after the end), in boss
  // units of the world camera, whose origin is the ground at the frame's
  // middle. The drawing side adds cam (its own view of that point), u, hp
  // and reduced; the mega form is drawn at size S twice over (drawMega).
  function art(ctx, t, phase, size, mega) {
    const e = evalRun(ctx, runAt(ctx.runs, t), t);
    const out = { t: (t - ctx.startAt) / 1000, root: copyRoot(e.r), gaitHz: e.gaitHz };
    for (const k of Object.keys(e.s)) if (e.s[k] !== undefined) out[k] = e.s[k];
    out.phase = phase; out.size = mega ? 'S' : size; out.mega = mega;
    out.rootAt = (tt) => { const g = Math.min(ctx.startAt + tt * 1000, ctx.endAt); return copyRoot(evalRun(ctx, runAt(ctx.runs, g), g).r); };
    return out;
  }
  const rigOf = perArt((a) => rig(a.mega ? Object.assign({}, a, { megaScale: 2, split: 1 }) : a, CAM));
  // The bones (ruling C10-N13 6, C10b commit 2; BONES.scorpion), each the frame the module's buildRig queues the
  // piece in: body B; body_plate0-2 the back plates' frames (plate 0 turned on its hinge while it opens),
  // body_plate2half the torn outer half of plate 2 hanging on its hinge (the base form's stage 2; its swing a
  // function of t); tail_seg0-4 and tail_telson the first tail's segment frames (addTail; each spike and the barb
  // ride theirs), tail_2... the mega form's second tail's (its collar rides tail_2seg0); per claw (clawL the rig's
  // sd 0) arm1 and arm2 (its IK), hand (H; the mega form's gauntlet rides it), fingerF (fFx) and fingerM (fMv).
  // Plate 3, the head, the core, the crown and the flank shields ride the body; the legs are never hit. A bone
  // is null exactly when the module queues nothing of it (buildRig's own conditions: its missing plates, the
  // hanging one and the armour): the base form drops plate 1 from stage 1 and plate 2 from stage 2 (hanging at
  // 2, gone at 3), while the mega form's crest blades ride plates 0-2 at every stage; the hanging half is the
  // base form's at stage 2 only; the second tail is the mega form's. m is the module's qaM: the frame's unit
  // axes to (X, -vy, vz) of the camera's proj, its origin's scaled by k (world units at w = 1); w null, the
  // camera's f = D / max(0.6, D - vz) point by point (cam: D 16, mn 0.6 / 16, kz 1 / k).
  const SC_CAM = Object.freeze({ ox: CAM.ox, oy: CAM.oy, D: CAM.D, mn: 0.6 / CAM.D, kz: 1 / CAM.k });
  function boneM(F) {
    const k = CAM.k, cw = CAM.cw, sw = CAM.sw, ce = CAM.ce, se = CAM.se, im = 1 / (F.m || 1), o = F.o;
    const C = [[cw, 0, sw], [-sw * se, -ce, cw * se], [-sw * ce, se, cw * ce]];      // rows: X, -vy, vz
    const ax = [vmul(F.a, im), vmul(F.b, im), vmul(F.c, im)], m = [];
    for (const r of C) m.push(vdot(r, ax[0]), vdot(r, ax[1]), vdot(r, ax[2]), k * vdot(r, o));
    return m;
  }
  // One part's bones at a time (ruling C10-N19 (2): poseOfArt builds a part's frames when they are asked for).
  function bonesOf(info, mega, stage, part) {
    if (!Object.prototype.hasOwnProperty.call(BONES.scorpion, part)) throw new RangeError(`boss-script: scorpion has no part ${String(part)}`);
    const B = info.B, P = info.P, px = BOSS.plates, py = BOSS.plateY, out = {};
    const put = (id, F) => { out[id] = F ? { m: boneM(F), w: null } : null; };
    if (part === 'body') {
      put('body', B);
      put('body_plate0', P.plateOpen > 0 ? fMul(fMul(fMul(B, fT(px[0] + 0.25, py, 0)), fRZ(0, 0, 0, -P.plateOpen * 1.05)), fT(-0.25, 0, 0)) : fMul(B, fRZ(px[0], py, 0, -0.06)));
      put('body_plate1', mega || stage < 1 ? fMul(B, fRZ(px[1], py, 0, -0.06)) : null);
      put('body_plate2', mega || stage < 2 ? fMul(B, fRZ(px[2], py, 0, -0.06)) : null);
      const sw = 0.1 * Math.sin(info.t * 2.3) + 0.04 * Math.sin(info.t * 5.1);
      put('body_plate2half', !mega && stage === 2 ? fMul(fMul(fMul(B, fT(px[2], py + 0.03, 0.66 * 0.92)), fRX(0, 0, 0, -1.95 + sw)), fT(0, 0, -0.33)) : null);
    } else if (part === 'tail') {
      for (const [k, pre] of [[0, 'tail_'], [1, 'tail_2']]) {
        const segs = k === 0 || mega ? info.tails[k].segs : null;
        for (let i = 0; i <= BOSS.tailN; i++) put(pre + (i < BOSS.tailN ? 'seg' + i : 'telson'), segs && segs[i]);
      }
    } else {
      const sd = part === 'clawL' ? 0 : 1;
      for (const q of ['arm1', 'arm2', 'hand', 'fingerF', 'fingerM']) put(part + '_' + q, info.claws[sd][q]);
    }
    // in BONES order
    const o = {};
    for (const id of Object.keys(BONES.scorpion[part])) o[id] = out[id];
    return o;
  }
  // the pose at the world frame, its parts in the C9/C10 frames (the header), its bones at the damage stage
  function derive(a, stage) {
    const mega = !!a.mega, info = rigOf(a);
    const part = (j, b) => {
      const o = P2(CAM, j), e = P2(CAM, b);
      return { x01: o[0] / FW, y01: o[1] / FH, rot: Math.atan2(e[1] - o[1], e[0] - o[0]), scale: fOf(CAM, j) };
    };
    const body = part(info.B.o, fPt(info.B, 1, 0, 0));
    const claw = (sd) => part(info.claws[sd].sh, info.claws[sd].tip);
    const facing = vdot(vnorm(info.root.c), CAM.V) >= 0 ? 1 : -1;
    const up = vnorm(a.root.U);
    const surface = a.act === 'fly' || up[1] >= 0.5 ? '' : up[1] <= -0.5 ? 'roof-' : 'wall-';
    return {
      x01: body.x01, y01: body.y01, r01: (2.6 * BK * U * sizeMul(a.size) * (mega ? 2 : 1)) / 2 / FH, facing,
      plane: a.back ? 'behind' : 'play', hidden: false,
      parts: { body, tail: part(info.tails[0].root, info.tails[0].tip), clawL: claw(0), clawR: claw(1) },
      key: (mega ? 'mega-' : '') + surface + (a.act || 'idle') + (facing < 0 ? '-l' : '-r'),
      bones: (part) => bonesOf(info, mega, stage, part), cam: SC_CAM, clip: null,
    };
  }
  // The weak spot: the module's own core (coreAt / coreAtMega). Exposure
  // (R16): "double damage while the plate is open" (its CORE EXPOSED call,
  // :1568), so exposed while plateOpen > 0; the core's glow the art draws
  // grows with the plate, 2.2 + 1.6 plateOpen core radii (paintFx :1068),
  // and the circle grows by that ratio. The mega form's plate stays shut, as
  // the approved mega view draws it.
  function weak(a) {
    const c = rigOf(a).core, po = c01(a.plateOpen || 0);
    return { x01: c.x / FW, y01: c.y / FH, r01: (c.r / FH) * (2.2 + 1.6 * po) / 2.2, exposed: po > 0 };
  }
  return { plan, art, derive, weak };
})();

// ======================================================================================
// THE NEON HYDRA (C9c): moved from boss-hydra.js (P2 checkpoint, sha1
// e100447497ee107ebff3593d2b34fc9ddaf0a89c; line numbers are that file's). Its
// scenes build the body pose P (battleP, overlordPose, applyAim, the cable run)
// in the pixels of the approved frame, 874 x 402, and draw it with drawSerpent
// and drawOverlord. So does this, with the views' own pixel offsets (the cables
// 10 px past the frame's edges, the run's far end at 0.82 of it), and then moves
// P to the world frame (ruling C9-F1): its ground point at the same frame
// fractions, every other pixel value its offset from that point times f = U / u
// (u the pose's own tank height, poseS: the body at its approved tank heights),
// design units (the heads' offsets and flight positions, the spire) as they
// are. Only what places the body's collar, the heads and the core is moved: the
// tube, the necks, the damage and the paint are the drawing's.
// ======================================================================================
IMPL.hydra = (() => {
  const ARENA = BOSSES.hydra.arena;
  const x01Of = (x) => (x - WB_FX) / FW;

  // ---- the module's helpers (:56-82), as they are ----
  const TAU = Math.PI * 2;
  const env = (x, a, b, ra, rb) => (x < a || x > b ? 0 : Math.min(ra > 0 ? c01((x - a) / ra) : 1, rb > 0 ? c01((b - x) / rb) : 1));
  const wrap = (t, P) => ((t % P) + P) % P;
  const wrapA = (a) => a - TAU * Math.round(a / TAU);              // (:2560)

  // ---- the 3D core (:236-286, 505-507): design units, x right, y UP, z toward the viewer ----
  const PITCH = 0.25, EYE = 360, HORIZ = 44;
  // mkCam without its light vectors, which shade only
  function mkCam(x, G, k, o) {
    o = o || {};
    const pitch = o.pitch == null ? PITCH : o.pitch, orb = o.orbit || 0;
    return { x, G, k, cp: Math.cos(pitch), sp: Math.sin(pitch), oc: Math.cos(orb), os: Math.sin(orb), orbit: orb, D: (o.eye || EYE) * (o.kRef || k), yh: o.yh == null ? HORIZ : o.yh };
  }
  // world point -> {x, y (px), s (perspective scale)}
  function pj(C, X, Y, Z) {
    const x1 = X * C.oc + Z * C.os, z1 = -X * C.os + Z * C.oc;
    const cy = Y * C.cp - z1 * C.sp, cz = z1 * C.cp + Y * C.sp;
    const s = C.D / (C.D - Math.min(cz * C.k, C.D * 0.8));
    return { x: C.x + x1 * C.k * s, y: C.G - (C.yh + (cy - C.yh) * s) * C.k, s };
  }
  const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const yawV = (v, c, s) => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  function frame(hd, p) {
    const cp = Math.cos(p), sp = Math.sin(p), ch = Math.cos(hd), sh = Math.sin(hd);
    const F = [cp * ch, -sp, cp * sh], Uv = [sp * ch, cp, sp * sh];
    return { F, U: Uv, L: cross3(F, Uv) };
  }
  const XF = (o, fr, sc) => ({ o, a: fr.F, b: fr.U, c: fr.L, sc });
  const xfP = (xf, p) => [xf.o[0] + (xf.a[0] * p[0] + xf.b[0] * p[1] + xf.c[0] * p[2]) * xf.sc, xf.o[1] + (xf.a[1] * p[0] + xf.b[1] * p[1] + xf.c[1] * p[2]) * xf.sc, xf.o[2] + (xf.a[2] * p[0] + xf.b[2] * p[1] + xf.c[2] * p[2]) * xf.sc];

  // ---- the species (:678-750): the S hydra's hood top 104 units above the roof ----
  const HYDRA = {
    top: 104,
    coil: { R0: 27, R1: 17, y0: 7.6, y1: 40, turns: 2.25, w0: 8, w1: 15, rise: 52, lean: 4 },
    tail: { len: 0.2 },
    neckW: [11, 8.5], collarR: 15,
    heads: [
      { kind: 'side', p: [-33, 9, 6], hd: Math.PI - 0.36, pitch: 0.1, hs: 1.45 },
      { kind: 'front', p: [0, 17, 2], hd: Math.PI / 2, pitch: 0.2, hs: 1.4 },
      { kind: 'side', p: [33, 9, 6], hd: 0.36, pitch: 0.1, hs: 1.45 },
    ],
  };
  const OVER = {
    top: 208,
    coil: { R0: 42, R1: 28, y0: 10, y1: 77, turns: 2.75, w0: 12, w1: 25, rise: 94, lean: 6 },
    tail: { len: 0.16 },
    neckW: [15, 11], collarR: 25,
    heads: [
      { kind: 'side', braid: 1, p: [-42, 64, -18], hd: Math.PI - 0.16, pitch: -0.2, hs: 1.5 },
      { kind: 'side', braid: 1, p: [-84, 26, -12], hd: Math.PI - 0.04, pitch: 0.12, hs: 1.55 },
      { kind: 'side', braid: 1, p: [-68, 50, 4], hd: Math.PI - 0.28, pitch: -0.06, hs: 1.6 },
      { kind: 'side', p: [-58, 6, 14], hd: Math.PI - 0.46, pitch: 0.26, hs: 1.6 },
      { kind: 'front', p: [0, 33, 4], hd: Math.PI / 2, pitch: 0.2, hs: 1.95 },
      { kind: 'side', p: [58, 6, 14], hd: 0.46, pitch: 0.26, hs: 1.6 },
      { kind: 'side', braid: 1, p: [68, 50, 4], hd: 0.28, pitch: -0.06, hs: 1.6 },
      { kind: 'side', braid: 1, p: [84, 26, -12], hd: 0.04, pitch: 0.12, hs: 1.55 },
      { kind: 'side', braid: 1, p: [42, 64, -18], hd: 0.16, pitch: -0.2, hs: 1.5 },
    ],
  };
  // the parts: the hydra's own three heads (the Overlord's 3, 4, 5, its magenta-spined ones; the six
  // braided necks' heads have no part of their own: the body's volumes take them, ruling C9-F4)
  const HEADS = [0, 1, 2], MEGA_HEADS = [3, 4, 5], SIDES_MEGA = [0, 1, 2, 3, 5, 6, 7, 8];
  const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
  const S_TANKS = 4.0, MEGA_TANKS = 8.0;
  const SPIRE_F = 2.6 / (S_TANKS * 0.8);
  const SPIRE_TALL = { h: 150 * SPIRE_F, arm: 22 * SPIRE_F, base: 22, cableY: -138 * SPIRE_F, needle: 26 * SPIRE_F };
  const OVER_REACH = 228, MEGA_U_MIN = 0.8125;
  // the weak spot's circle: round the core's gold diamond (CORE_PTS, :1234: 5.4 to 13.8 along the
  // head), half its length, at the head's own scale H.hs, centred on the core (rigOf's H.core)
  const CORE_R = (13.8 - 5.4) / 2;

  // ---- the body (coilPt :763-779, cablePt :784-795, bodySamples :797-813) ----
  // The parts read only the collar, the body's last sample (s 1.1): the rise out of the top loop; the
  // bones read every sample (coilPt, bodyPts).
  function coilRise(s, P, CF) {
    const c = CF.coil, br = P.reduced ? 0 : Math.sin(P.t * 1.6) * 0.012, sw = 1 + (P.swell || 0), yaw = P.yaw || 0;
    const f = (s - 1) / 0.1, lz = c.R1 + c.lean * f * f;
    return { p: [lz * Math.sin(yaw), lerp(c.y1, c.rise, f) * (1 + br), lz * Math.cos(yaw)], w: c.w1 * sw };
  }
  const cabY = (cb, X) => { const f = c01((X - cb.ax) / ((cb.bx - cb.ax) || 1)); return lerp(cb.ay, cb.by, f) + cb.sag * 4 * f * (1 - f); };
  function cablePt(s, P, CF) {
    const cb = P.cab, k = P.k, c = CF.coil, sc = clamp(s, 0, 1);
    const Xp = cb.xh - cb.dir * (1 - sc) * cb.L, yc = cabY(cb, Xp);
    const X = (Xp - P.x) / k, Yc = (P.G - yc) / k;
    const ph = ((Xp + (cb.slide || 0)) / cb.lam) * TAU;
    let w = lerp(c.w0 * 1.25, c.w1 * 1.05, sc);
    let x = X, y = Yc + 1.5 + Math.cos(ph) * 5.5 - (0.5 - 0.5 * Math.cos(ph)) * 6, z = Math.sin(ph) * 8;
    if (s > 0.84) { const f = ease((s - 0.84) / 0.26); x += cb.dir * f * 3; y = lerp(y, Yc + 21, f); z = lerp(z, 3, f); }
    if (s < 0) { const f = -s / CF.tail.len; y -= f * f * 12; x -= cb.dir * f * 10; z += f * 4; w = lerp(c.w0, c.w0 * 0.3, f); }
    return { p: [x, y, z], w };
  }
  const BODY_N = 84;
  function collarOf(P, CF) {
    const s0 = -CF.tail.len, s1 = 1.1, s = s0 + (s1 - s0) * (BODY_N / BODY_N);
    let a = coilRise(s, P, CF);
    if (P.cab && P.blend > 0) { const b = cablePt(s, P, CF), f = P.blend; a = { p: lerp3(a.p, b.p, f), w: lerp(a.w, b.w, f) }; }
    return a.p;
  }

  // ---- the rig (rigOf :816-853): the camera, the collar and every head's frame ----
  function rig(P, CF) {
    const C = P.cam || mkCam(P.x, P.G, P.k, P.camO);
    const collar = collarOf(P, CF);
    const k = P.k, t = P.t, yaw = P.yaw || 0, cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const am = P.reduced ? 0.35 : 1, sp = P.reduced ? 0.6 : 1;
    const heads = CF.heads.map((hd, i) => {
      const ov = (P.heads && P.heads[i]) || {}, ph = i * 1.7 + 0.4, side = hd.kind === 'side';
      const bob = [Math.sin(t * 1.1 * sp + ph) * (side ? 2.0 : 1.2) * am, Math.sin(t * 1.5 * sp + ph * 1.3) * 1.7 * am, Math.sin(t * 0.8 * sp + ph) * 1.1 * am];
      const loc = [hd.p[0] + bob[0] + (ov.dx || 0), hd.p[1] + bob[1] + (ov.dy || 0), hd.p[2] + bob[2] + (ov.dz || 0)];
      const hdg = hd.hd + (ov.dhd || 0) + Math.sin(t * 1.2 * sp + ph) * 0.07 * am;
      const pit = hd.pitch + (ov.dp || 0) + Math.sin(t * 1.3 * sp + ph * 0.7) * 0.05 * am;
      const homeO = add3(collar, yawV(loc, cyw, syw)), homeFr = frame(hdg - yaw, pit);
      let o = homeO, fr = homeFr;
      if (ov.off) { o = [ov.wx, ov.wy, ov.wz]; fr = frame(ov.whd, ov.wp || 0); }
      const sc = hd.hs * (ov.grow == null ? 1 : ov.grow);
      const xf = XF(o, fr, sc), op = pj(C, o[0], o[1], o[2]);
      // (the bones') i, off, jaw and the home frame homeX, as rigOf has them (H.home)
      return { hd, i, xf, op, hs: sc * k * op.s, home: { o: homeO, whd: hdg - yaw, wp: pit }, homeX: XF(homeO, homeFr, hd.hs), off: !!ov.off, jaw: c01(ov.jaw || 0) };
    });
    return { C, collar, heads };
  }

  // ---- the views' stage at the approved frame (scStage :2700-2707; makeStage :2357-2372 with no kit,
  // as the approved views were probed: a Skyline gap reads as the default floor, 0.8 of the frame) ----
  const VW = 874, VH = 402;
  const TANK_U = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const gyV = (x) => {
    const v = +groundY01(ARENA, c01(x / VW));
    if (!finite(v)) return VH * 0.8;
    if (v > 1.05 && v <= 1.5) return VH * 0.8;
    return v <= 1.05 ? v * VH : v;
  };
  const U0 = TANK_U(VW, VH), BX = VW * 0.5, GV = gyV(BX), K = (S_TANKS * U0 * 1.15) / HYDRA.top;
  const CAMV = mkCam(BX, GV, K);
  const SIDE_X = BX / VW;                                              // the spire, in frame fractions
  // battleP (:2695-2699), the damage stage left to the drawing
  const battleP = (t, extra) => Object.assign({ x: BX, G: GV, k: K, t, yaw: 0, look: 0, phase: 1, act: 'idle', hp: 1, reduced: false, blend: 0, cab: null, rig: true, neon: 1, spire: SPIRE_TALL, cam: CAMV }, extra || {});
  // cableDef (:1150-1157)
  function cableDef(P, CF, side, xEnd, rise) {
    const sp = P.spire || CF.spire, C = P.cam || mkCam(P.x, P.G, P.k);
    const tip = pj(C, side * ((sp.arm || 7) - 0.4), -sp.cableY + 0.2, 0);
    const ax = tip.x, y = tip.y;
    return side > 0
      ? { ax, ay: y, bx: xEnd, by: y - (rise || 0), sag: Math.abs(xEnd - ax) * 0.075 }
      : { ax: xEnd, ay: y - (rise || 0), bx: ax, by: y, sag: Math.abs(xEnd - ax) * 0.075 };
  }
  // a point on the roof under a screen x (groundW :2561), in the units of the camera C (the views'
  // CAMV; the Overlord's own, DERIVED: the art aims no head of its)
  const groundW = (x, C) => [(x - C.x) / C.k, (C.G - gyV(x)) / C.k, 0];
  // applyAim (:2602-2616): a lunging head turns and pitches to point at its target on the roof
  function applyAim(P, CF, ovs) {
    const R0 = rig(Object.assign({}, P, { heads: ovs.map((o) => ({ dx: o.dx, dy: o.dy, off: o.off, wx: o.wx, wy: o.wy, wz: o.wz, whd: o.whd })) }), CF);
    const yaw = P.yaw || 0;
    return ovs.map((o, i) => {
      const H = R0.heads[i];
      if (!o.lunge || o.aimX == null || o.off) return o;
      const tg = groundW(o.aimX, P.cam), D = sub3(tg, H.xf.o);
      const hW = Math.atan2(D[2], D[0]), pW = Math.atan2(-D[1], Math.hypot(D[0], D[2]));
      const dh = wrapA(hW + yaw - H.hd.hd), dp = clamp(pW - H.hd.pitch, -0.4, 0.9);
      const Dl = yawV(norm3(D), Math.cos(-yaw), Math.sin(-yaw));
      return Object.assign({}, o, { dhd: (o.dhd || 0) + dh * o.lunge * 0.85, dp: (o.dp || 0) + dp * o.lunge, dx: (o.dx || 0) + Dl[0] * 5 * o.lunge, dy: (o.dy || 0) + Dl[1] * 5 * o.lunge, dz: (o.dz || 0) + Dl[2] * 5 * o.lunge });
    });
  }

  // ---- the views' loops, each attack beat held as a stand (the base the beats are laid over) ----
  // A base: {view, yaw, blend, xh (the cable run's head, px, or null), neon, flare?, cables, heads}.
  const P0 = battleP(0);
  const CABS = [cableDef(P0, HYDRA, -1, -10, VH * 0.05), cableDef(P0, HYDRA, 1, VW + 10, VH * 0.05)];   // buildP1 :2715, buildP3 :2880
  // viewP1 (:2712-2756): coiled on the spire; the middle head's slow look and its hiss at 8.1-9.2
  function baseP1(lt) {
    const hiss = env(lt, 8.1, 9.2, 0.25, 0.4);
    return { view: 'p1', yaw: 0, blend: 0, xh: null, neon: 1, flare: hiss, cables: CABS,
      heads: [{}, { jaw: hiss, charge: hiss * 0.6, dy: 2 * hiss, dp: -0.15 * hiss, dhd: Math.sin((lt * TAU) / 10) * 0.25 }, {}] };
  }
  // viewP2 (:2757-2874): the cable run out and back, the roar as it climbs on
  const DROP = VH * 0.03 + 46 * K;
  const CAB_R = cableDef(P0, HYDRA, 1, VW + 10, -DROP), CAB_L = cableDef(P0, HYDRA, -1, -10, -DROP);
  const BODY_L = 124 * K, LAM = 42 * K;
  const XH0 = BX + 12 * K + BODY_L, XH1 = VW * 0.82;
  const xhAt = (tl) => (tl < 2.2 ? XH0 : tl < 5.2 ? lerp(XH0, XH1, ease((tl - 2.2) / 3)) : tl < 7.6 ? XH1 : tl < 10.4 ? lerp(XH1, XH0, ease((tl - 7.6) / 2.8)) : XH0);
  const blendAt = (tl) => (tl < 1.1 ? 0 : tl < 2.2 ? ease((tl - 1.1) / 1.1) : tl < 10.4 ? 1 : tl < 11.4 ? 1 - ease((tl - 10.4) / 1.0) : 0);
  const yawAt = (tl) => 0.55 * env(tl, 1.6, 7.9, 0.9, 0.9) - 0.42 * env(tl, 7.8, 10.9, 0.7, 0.7);
  function baseP2(lt) {
    const roar = env(lt, 0.05, 1.15, 0.25, 0.35);
    return { view: 'p2', yaw: yawAt(lt), blend: blendAt(lt), xh: xhAt(lt), neon: 1.2, flare: Math.max(roar, 0.35), cables: [CAB_L, CAB_R],
      heads: [{}, { jaw: roar, charge: roar * 0.8, dy: 2 * roar, dp: -0.2 * roar }, {}] };
  }
  // viewP3 (:2876-2983): the heads fly on 3D orbits round the spire, tethered
  const OM = (TAU * 2) / 12;
  const VK = clamp((GV - VH * 0.16) / (VH * 0.64), 0.6, 1);
  const toW = (x, y) => [(x - BX) / K, (GV - y) / K];
  function headW(i, tl) {
    let X, Y, Z;
    if (i === 0) { const a = OM * tl; [X, Y] = toW(VW * 0.3 + VW * 0.075 * Math.sin(a), GV - (VH * 0.47 - VH * 0.06 * Math.sin(2 * a + 0.6)) * VK); Z = 26 * Math.cos(a) + 6; }
    else if (i === 2) { const a = OM * tl + 1.1; [X, Y] = toW(VW * 0.7 - VW * 0.075 * Math.sin(a), GV - (VH * 0.45 - VH * 0.06 * Math.sin(2 * a + 1.1)) * VK); Z = 26 * Math.cos(a + Math.PI) + 6; }
    else { const a = (TAU * tl) / 12; [X, Y] = toW(VW * 0.5 + VW * 0.03 * Math.sin(a), GV - (VH * 0.5 - VH * 0.025 * Math.sin(3 * a)) * VK); Z = 30 + 10 * Math.cos(a); }
    return [X, Y, Z];
  }
  function baseP3(lt) {
    const heads = [0, 1, 2].map((i) => {
      const p = headW(i, lt), q = headW(i, lt + 0.12);
      const v = sub3(q, p), hv = Math.hypot(v[0], v[2]);
      if (i === 1) return { off: true, wx: p[0], wy: p[1], wz: p[2], whd: Math.PI / 2 + 0.25 * Math.sin((TAU * lt) / 12), wp: 0.25, thrust: 1, charge: 0, jaw: 0 };
      // face the way it flies, but keep turned toward the middle of the arena to fire
      let hd = Math.atan2(v[2], v[0]); const toMid = i === 0 ? 0.25 : Math.PI - 0.25;
      hd = lerp(toMid, hd, hv > 0.5 ? 0.45 : 0);
      return { off: true, wx: p[0], wy: p[1], wz: p[2], whd: hd, wp: 0.18, thrust: 1, jaw: 0, charge: 0 };
    });
    return { view: 'p3', yaw: 0, blend: 0, xh: null, neon: 1.3, cables: CABS, heads };
  }
  // viewMega (megaFrame :3041-3053, buildMega :3054-3082): the Overlord on the spire, its camera eased
  // out at this frame (u, kOv, the eye's kRef), its crown breathing (overlordPose :1916-1927) and
  // swaying slowly. The breath runs on te, the time since the mega form's loop began, and the sway on
  // its loop time.
  const MEGA = (() => {
    const k0 = (S_TANKS * U0 * 1.3) / HYDRA.top, top = Math.max(6, VH * 0.02);
    const kFit = (GV - top) / OVER_REACH;
    const u = clamp((kFit * OVER.top) / MEGA_TANKS, U0 * MEGA_U_MIN, U0);
    let k = k0;
    if (u < U0) k *= u / U0;
    const kOv = Math.max(0.6 * (MEGA_TANKS * u) / OVER.top, Math.min((MEGA_TANKS * u) / OVER.top, kFit));
    const f = k / kOv;
    const spire = { h: SPIRE_TALL.h * f, arm: SPIRE_TALL.arm * f, base: SPIRE_TALL.base * f, cableY: SPIRE_TALL.cableY * f, needle: SPIRE_TALL.needle * f };
    const cam = mkCam(BX, GV, kOv, { kRef: k });
    const p0 = { x: BX, G: GV, k: kOv, cam, spire };
    return { kOv, cam, spire, cables: [cableDef(Object.assign({}, p0), OVER, -1, -10, VH * 0.05), cableDef(Object.assign({}, p0), OVER, 1, VW + 10, VH * 0.05)] };
  })();
  function baseMega(lt, te) {
    const heads = OVER.heads.map((hd, i) => {
      if (hd.kind === 'front') return { dy: Math.sin(te * 0.9) * 1.5 };
      const w = Math.sin(te * 1.25 - i * 0.7), sd = hd.p[0] < 0 ? -1 : 1;
      return { dx: sd * w * 2.5, dy: w * 3, dp: w * 0.08, dhd: -sd * w * 0.06 };
    });
    return { view: 'mega', yaw: 0.24 * Math.sin((TAU * lt) / 12), heads };
  }
  const LOOP = { p1: baseP1, p2: baseP2, p3: baseP3 };
  const PERIOD = { p1: 10, p2: 12, p3: 12, mega: 12 };

  // ---- the attacks ------------------------------------------------------------------------------
  const WEAPONS = { neon_darts: 'darts', glitch_missiles: 'missiles', emp_pulse: 'emp', laser_grid: 'grid' };
  const THROWN = ['darts', 'missiles', 'emp', 'grid'];
  // Each beat in art seconds from its start: span to the impact, len its own length.
  const SALVO = { flight: 0.42, gap: 0.12, n: 3 };                       // addSalvo (:2563-2565), every view's three darts
  const SALVO_DUR = 0.7 + SALVO.gap * SALVO.n + 0.35;                     // salvoHeadOv (:2588-2600)
  const BEATS = {
    // phase 1's Neon Darts (viewP1): the body turns from 1.8 s before the first dart lands to 1.0 s
    // after (yawTrack), the side head lunging and spitting in its salvo's window
    darts1: { span: 1.8, len: 2.8, turn: true },
    // phase 2's (viewP2): from the red strip, 1.5 s before the first dart, to the salvo's end
    darts2: { span: 1.5, len: 1.5 - SALVO.flight - 0.7 + SALVO_DUR },
    // Glitch Missiles (viewP3): the jaw opening 0.45 s before the first launch, two launches 0.35 s
    // apart, each landing 1.9 s after its launch
    missiles: { span: 0.45 + 1.9, len: 0.8 + 0.35, launches: [0.45, 0.8] },
    // the EMP Pulse (viewP3): the charge from its strip to the pulse 1.5 s later, the jaw after it
    emp: { span: 1.5, len: 2.1 },
    // the Laser Grid (viewMega): from 0.4 s before its red lines to the beams 1.5 s after them, the sweep
    // (1.6 s, ending at sweep) and the crown's settling (0.5 s)
    grid: { span: 1.9, len: 4.0, sweep: 3.5 },
  };
  // where along the frame a marker is (a strip's middle)
  const markX = (m) => x01Of(m.x0 !== undefined ? (m.x0 + m.x1) / 2 : m.x);
  // A record's beat over the view the body is in (null: the art throws no such attack there). DERIVED
  // (the art shows one case each, the owner's at G1): phase 1's darts fire the side head on each
  // strip's side, at its first strip there, turning the body 0.3 toward a single side and not at all
  // for both; phase 2's fire the near head as the run faces (the left head facing right, as approved;
  // the right one looking back), at the first strip; the missiles fire each side head with a circle on
  // its side, the art's volley of two whatever the count. The Overlord throws its phase's weapons with
  // its own heads 3, 4 and 5 (the header's DERIVED list): the darts as phase 1's with no turn, at phase
  // 2's salvo timing; the missiles and the EMP Pulse as phase 3's, its heads on their necks.
  function layBeat(ctx, a, kind, view) {
    const xs = a.markers.map(markX), extra = {}, mega = view === 'mega';
    const L = xs.filter((x) => x < SIDE_X), R = xs.filter((x) => x >= SIDE_X);
    let B;
    if (kind === 'darts') {
      if (view === 'p1') {
        B = BEATS.darts1;
        extra.aims = [...(L.length ? [[0, L[0] * VW]] : []), ...(R.length ? [[2, R[0] * VW]] : [])];
        extra.v = L.length && R.length ? 0 : R.length ? 0.3 : -0.3;
      } else if (view === 'p2') {
        B = BEATS.darts2;
        extra.aims = [[baseAt(ctx, runAt(ctx.runs, a.t0), a.t0).yaw >= 0 ? 0 : 2, xs[0] * VW]];
      } else if (mega) {
        B = BEATS.darts2;
        extra.aims = [...(L.length ? [[3, L[0] * VW]] : []), ...(R.length ? [[5, R[0] * VW]] : [])];
      } else return null;
    } else if (kind === 'missiles') {
      if (view !== 'p3' && !mega) return null;
      B = BEATS.missiles;
      extra.heads = [...(L.length ? [mega ? 3 : 0] : []), ...(R.length ? [mega ? 5 : 2] : [])];
      extra.neck = mega;
    } else if (kind === 'emp') {
      if (view !== 'p3' && !mega) return null;
      B = BEATS.emp;
      extra.head = mega ? 4 : 1;
    } else {
      if (view !== 'mega') return null;
      B = BEATS.grid;
    }
    const sigma = B.span / ((a.impactAt - a.t0) / 1000);
    const gEnd = B.len <= B.span ? a.t0 + (B.len / sigma) * 1000 : a.impactAt + (B.len - B.span) * 1000;
    return Object.assign({ g0: a.t0, gi: a.impactAt, kind, B, sigma, gEnd }, extra);
  }

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts:
  //   stand  {g0, view, megaT0?}            the entrance (phase 1's stance), the merge (the mega form's)
  //   loop   {g0, view}                     the view's loop from its start
  //   move   {g0, g1, view, from, to}       a phase change's transition, from the base it cuts
  // and every attack as a beat over them (they move the heads, and in phase 1 and the mega form turn
  // the body, never carrying it anywhere), on over a phase change's move and the loop after it.
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const endAt = R.end ? R.end.at : Infinity;
    const ctx = { runs, overlays, startAt, endAt };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1' });
    runs.push({ type: 'loop', g0: startAt, view: 'p1' });
    // the events (the framework's recordEvents; a spark snake's zap is left out)
    const ev = recordEvents(R, WEAPONS);
    // busy: until the body is free (a phase change's move, the merge); limbs: until the heads are
    // free (the merge; never a move, ruling C9-F11)
    let busy = -Infinity, limbs = -Infinity, view = 'p1', mega = false;
    const last = { darts: null, missiles: null, emp: null, grid: null };   // each kind's last beat laid
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema draws those 6 s, and the
        // Overlord then stands on the spire and loops
        const megaT0 = e.at + MERGE_MS;
        cut(runs, e.at);
        runs.push({ type: 'stand', g0: e.at, view: 'mega', megaT0, merge: true });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega' });
        busy = limbs = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;
        const g0 = Math.max(e.at, busy), g1 = g0 + TRANSITION_MS;
        const from = baseAt(ctx, runAt(runs, g0), g0), ov0 = ovFrom(runs, g0);   // a beat laid before it plays on over it
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, from, to: LOOP[next](0), ov0 });
        runs.push({ type: 'loop', g0: g1, view: next, ov0 });
        busy = g1; view = next;
        continue;
      }
      // thrown from where the heads are, while they are free (over a phase change's move too,
      // C9-F11), one of a kind at a time (the first wins), but a Laser Grid takes over in the last
      // one's settle, once its sweep has ended (the header): the new one ramps from where the last one
      // has its heads and the sway (carry)
      const a = e.a, kind = WEAPONS[a.weapon], prev = last[kind];
      if (a.t0 < limbs || !(a.impactAt > a.t0)) continue;
      let carry = null;
      if (prev && a.t0 < prev.gEnd) {
        if (kind !== 'grid' || a.t0 < prev.gi + (prev.B.sweep - prev.B.span) * 1000) continue;
        carry = gridAt(prev, elOf(prev, a.t0));
      }
      const o = layBeat(ctx, a, kind, view);
      if (!o) continue;
      if (carry) o.carry = carry;
      overlays.push(o);
      last[kind] = o;
    }
    return ctx;
  }
  // a beat's art time at t: time-scaled into [g0, gi], then the recovery at the art's own speed
  const elOf = (o, t) => (t <= o.gi ? o.sigma * (t - o.g0) / 1000 : o.B.span + (t - o.gi) / 1000);
  // The Laser Grid's two curves at its art time el (buildMega :3071-3079): e, its heads' charge, and
  // damp, the sway's settling. One that takes over from the last one's settle starts both where that
  // one has them (carry) and ramps them up as the art does from rest; its fall is the art's.
  function gridAt(o, el) {
    const c = o.carry;
    if (!c) return { e: env(el, 0.4, 3.8, 0.6, 0.4), damp: env(el, 0, 4.0, 0.5, 0.6) };
    return { e: Math.min(lerp(c.e, 1, c01((el - 0.4) / 0.6)), c01((3.8 - el) / 0.4)), damp: Math.min(lerp(c.damp, 1, c01(el / 0.5)), c01((4.0 - el) / 0.6)) };
  }

  // ---- evaluation ---------------------------------------------------------------------------------
  // the base of a run at t (view px)
  function baseAt(ctx, run, t) {
    if (run.type === 'stand') return run.view === 'mega' ? baseMega(0, (t - run.megaT0) / 1000) : baseP1(0);
    if (run.type === 'move') return moveBase(ctx, run, t);
    const el = (t - run.g0) / 1000;
    return run.view === 'mega' ? baseMega(wrap(el, PERIOD.mega), el) : LOOP[run.view](wrap(el, PERIOD[run.view]));
  }
  const NUMS = ['dx', 'dy', 'dz', 'dhd', 'dp', 'jaw', 'charge'];
  const mixHead = (h, z, e) => { const o = {}; for (const f of NUMS) o[f] = lerp(h[f] || 0, z[f] || 0, e); return o; };
  const mixCable = (c, z, e) => ({ ax: lerp(c.ax, z.ax, e), ay: lerp(c.ay, z.ay, e), bx: lerp(c.bx, z.bx, e), by: lerp(c.by, z.by, e), sag: lerp(c.sag, z.sag, e) });
  // A phase change (spec 3.0: 2 s, the boss's own transition move; DERIVED, the art has none): an
  // eased blend of the two views' poses, the cables with them. Off its cable it runs back along it to
  // the spire (the first 0.6 s) and climbs down onto the coil (0.5-1.2 s). Into phase 3 the heads
  // settle on their necks (by 1.2 s), blast off them there, as they stand (the art's "the three heads
  // blast off their necks"), and fly to the swarm's start (1.2-2 s), their thrusters lighting.
  const KD = 0.6;
  function moveBase(ctx, run, t) {
    const k = c01((t - run.g0) / (run.g1 - run.g0)), e = ease(k), A = run.from, Z = run.to;
    const B = { view: run.view, yaw: lerp(A.yaw, Z.yaw, e), blend: lerp(A.blend, Z.blend, ease((k - 0.25) / 0.35)), neon: lerp(A.neon, Z.neon, e),
      xh: A.xh != null ? lerp(A.xh, XH0, ease(k / 0.3)) : Z.xh, cables: A.cables.map((c, j) => mixCable(c, Z.cables[j], e)) };
    if (A.flare !== undefined || Z.flare !== undefined) B.flare = lerp(A.flare || 0, Z.flare || 0, e);
    if (!(Z.heads[0].off && !A.heads[0].off)) B.heads = A.heads.map((h, i) => mixHead(h, Z.heads[i], e));
    else if (k < KD) B.heads = A.heads.map((h) => mixHead(h, {}, ease(k / KD)));
    else {
      const D = detachOf(ctx, run), q = ease((k - KD) / (1 - KD));
      B.heads = Z.heads.map((z, i) => {
        const d = D[i];
        return { off: true, wx: lerp(d.o[0], z.wx, q), wy: lerp(d.o[1], z.wy, q), wz: lerp(d.o[2], z.wz, q), whd: d.whd + wrapA(z.whd - d.whd) * q, wp: lerp(d.wp, z.wp, q),
          thrust: lerp(0, z.thrust, q), jaw: lerp(0, z.jaw || 0, q), charge: lerp(0, z.charge || 0, q) };
      });
    }
    return B;
  }
  // where each head stands when it blasts off: its frame on its neck at that moment (the beats over it
  // included), so it leaves from there without a jump
  function detachOf(ctx, run) {
    if (run.detach) return run.detach;
    const td = run.g0 + KD * (run.g1 - run.g0), A = run.from, Z = run.to, e = ease(KD);
    const B = { view: run.view, yaw: lerp(A.yaw, Z.yaw, e), blend: lerp(A.blend, Z.blend, ease((KD - 0.25) / 0.35)), neon: lerp(A.neon, Z.neon, e),
      xh: A.xh != null ? lerp(A.xh, XH0, ease(KD / 0.3)) : Z.xh, cables: A.cables.map((c, j) => mixCable(c, Z.cables[j], e)), heads: A.heads.map((h) => mixHead(h, {}, 1)) };
    const P = assemble(B, (td - ctx.startAt) / 1000, overlaid(ctx, run, td, B));
    run.detach = rig(P, HYDRA).heads.map((H) => H.home);
    return run.detach;
  }
  // the beats laid over this run at t: the turn they add, the mega form's sway they settle, the heads.
  // A beat thrown in the move into phase 3 (ruling C9-F11; DERIVED) sets no pitch while the heads
  // still stand on their necks (the rig reads none there), and from the moment they blast off it
  // eases its pitch in over their flight (fly, 0 at the blast-off, 1 once the move ends), so the heads
  // leave their necks as they stand, without a jump; everywhere else fly is 1 and the beat is the art's.
  function overlaid(ctx, run, t, B) {
    const heads = B.heads.map((h) => Object.assign({}, h));
    let yaw = 0, damp = 0, aim = false;
    const fly = run.type === 'move' && heads.some((h) => h.off) ? ease((c01((t - run.g0) / (run.g1 - run.g0)) - KD) / (1 - KD)) : 1;
    for (const kind of THROWN) {
      const o = lastOverlay(ctx.overlays, run, t, kind);
      if (!o) continue;
      const el = elOf(o, t);
      if (!(el >= 0 && el <= o.B.len)) continue;
      if (kind === 'darts') {
        // yawTrack (:2709) and salvoHeadOv (:2588-2600)
        if (o.B.turn) yaw += o.v * env(el, 0, o.B.len, 0.7, 0.8);
        const a = el - (o.B.span - SALVO.flight - 0.7);
        if (a < 0 || a > SALVO_DUR) continue;
        const e = env(a, 0, SALVO_DUR, 0.4, 0.35);
        for (const [h, x] of o.aims) {
          const ov = heads[h];
          ov.jaw = Math.max(ov.jaw || 0, e); ov.charge = Math.max(ov.charge || 0, e * (a < 0.7 ? a / 0.7 : 1));
          ov.lunge = e; ov.aimX = x; aim = true;
        }
      } else if (kind === 'missiles') {
        // the side heads' jaws and pitch (buildP3 :2904-2906); the Overlord's on their necks, pitched
        // to the same launch pitch through their own (DERIVED)
        for (const h of o.heads) {
          const ov = heads[h];
          let jaw = ov.jaw || 0, wp = ov.wp || 0, dp = ov.dp || 0;
          const up = o.neck ? -0.35 - OVER.heads[h].pitch : 0;
          for (const L of o.B.launches) { const e = env(el, L - 0.45, L + 0.35, 0.3, 0.3); jaw = Math.max(jaw, e); wp = lerp(wp, -0.35, fly < 1 ? e * fly : e); dp = lerp(dp, up, e); }
          if (o.neck) { ov.dp = dp; ov.charge = Math.max(ov.charge || 0, jaw); } else { ov.wp = wp; ov.charge = jaw; }
          ov.jaw = jaw;
        }
      } else if (kind === 'emp') {
        // the middle head (chargeAt and its release, buildP3 :2894, 2900); the Overlord's, head 4, on its
        // neck: the same charge and pitch up, no thrusters (DERIVED)
        const c = env(el, 0, 1.65, 1.5, 0.15), ov = heads[o.head];
        if (o.head === 1 && fly < 1) { ov.wp = lerp(ov.wp || 0, 0.25 - 0.2 * c, fly); ov.thrust = lerp(ov.thrust || 0, 1 + 0.4 * c, fly); } else if (o.head === 1) { ov.wp = 0.25 - 0.2 * c; ov.thrust = 1 + 0.4 * c; } else ov.dp = (ov.dp || 0) - 0.2 * c;
        ov.charge = c; ov.jaw = Math.max(c, env(el, 1.5, 2.1, 0.05, 0.4));
      } else {
        // the eight side heads and the middle one (buildMega :3071-3076), the sway settled (:3079); a
        // charge another beat has higher (the Overlord's darts, missiles or EMP) is kept
        const { e, damp: d } = gridAt(o, el);
        if (e > 0) {
          for (const hi of SIDES_MEGA) { const ov = heads[hi]; ov.jaw = Math.max(ov.jaw || 0, e); ov.charge = Math.max(ov.charge || 0, e); ov.dp = (ov.dp || 0) + 0.4 * e; }
          heads[4].charge = Math.max(heads[4].charge || 0, e * 0.6); heads[4].jaw = Math.max(heads[4].jaw || 0, e * 0.4);
        }
        damp = Math.max(damp, d);
      }
    }
    return { yaw, damp, heads, aim };
  }
  // the scene's body pose P at the approved frame (view px), as its views build it
  function assemble(B, tSec, O) {
    if (B.view === 'mega') {
      const M = { x: BX, G: GV, k: MEGA.kOv, t: tSec, yaw: B.yaw * (1 - O.damp * 0.8), look: 0, phase: 3, act: 'idle', hp: 1, reduced: false, blend: 0, cab: null, heads: O.heads,
        rig: true, cables: MEGA.cables, neon: 1.25, cam: MEGA.cam, spire: MEGA.spire, cableFade: false };
      if (O.aim) M.heads = applyAim(M, OVER, O.heads);
      return M;
    }
    const P = battleP(tSec, { yaw: B.yaw + O.yaw, blend: B.blend, neon: B.neon });
    if (B.xh != null) P.cab = Object.assign({}, CAB_R, { xh: B.xh, dir: 1, L: BODY_L, lam: LAM, slide: 0 });
    P.cables = B.cables; P.cableFade = false;
    if (B.flare !== undefined) P.flare = B.flare;
    P.heads = O.aim ? applyAim(P, HYDRA, O.heads) : O.heads;
    return P;
  }
  // P moved to the world frame (ruling C9-F1), as the probe moves the module's: every head as the
  // fields rigOf reads (applyAim has spent lunge and aimX), the camera left for rigOf to make (the mega
  // form's eye distance kept as camO), hp, the stage, act and phase left to the drawing and the pose
  const headN = (h) => {
    const q = { dx: h.dx || 0, dy: h.dy || 0, dz: h.dz || 0, dhd: h.dhd || 0, dp: h.dp || 0, jaw: h.jaw || 0, charge: h.charge || 0, thrust: h.thrust || 0, off: !!h.off };
    if (h.off) Object.assign(q, { wx: h.wx, wy: h.wy, wz: h.wz, whd: h.whd, wp: h.wp || 0 });
    return q;
  };
  function toWorld(P, mega) {
    const u = mega ? (P.k * OVER.top) / MEGA_TANKS : (P.k * HYDRA.top) / (S_TANKS * SIZE_MUL.M);   // poseS (:3579-3584)
    const f = U / u, X0 = (P.x / VW) * FW, G0 = (P.G / VH) * FH;
    const X = (x) => X0 + (x - P.x) * f, Y = (y) => G0 + (y - P.G) * f;
    const cb = (c) => ({ ax: X(c.ax), ay: Y(c.ay), bx: X(c.bx), by: Y(c.by), sag: c.sag * f });
    const out = { t: P.t, x: X0, G: G0, k: P.k * f, yaw: P.yaw, look: P.look, blend: P.blend,
      cab: P.cab ? Object.assign(cb(P.cab), { xh: X(P.cab.xh), dir: P.cab.dir, L: P.cab.L * f, lam: P.cab.lam * f, slide: P.cab.slide * f }) : null,
      rig: P.rig, neon: P.neon, spire: Object.assign({}, P.spire), cables: P.cables ? P.cables.map(cb) : null, cableFade: P.cableFade, reduced: P.reduced, heads: P.heads.map(headN) };
    if (P.flare !== undefined) out.flare = P.flare;
    if (mega) out.camO = { kRef: (P.cam.D / EYE) * f };
    return out;
  }
  // the size rule: drawPose (:3585-3594) scales the whole pose about its ground point, here as a pose
  function sized(P, q) {
    if (q === 1) return P;
    const X = (x) => P.x + (x - P.x) * q, Y = (y) => P.G + (y - P.G) * q;
    const cb = (c) => ({ ax: X(c.ax), ay: Y(c.ay), bx: X(c.bx), by: Y(c.by), sag: c.sag * q });
    const out = Object.assign({}, P, { k: P.k * q, cab: P.cab ? Object.assign(cb(P.cab), { xh: X(P.cab.xh), dir: P.cab.dir, L: P.cab.L * q, lam: P.cab.lam * q, slide: P.cab.slide * q }) : null, cables: P.cables ? P.cables.map(cb) : null });
    if (P.camO) out.camO = { kRef: P.camO.kRef * q };
    return out;
  }

  // ---- the bones (ruling C10-N13; the header) -------------------------------------------------------
  // The module's coilPt whole (:763-779: the coil, the rise and the tail), bodySamples (:797-813) without
  // the camera, neckCtl (:1336-1350, its memo left out), jawXF (:1198-1204) and haloFrame / haloSegXF
  // (:1878-1890), as they are. The bones are read off the pose at its world frame (a.pose, size M's
  // scale), not off sized(): drawPose scales the drawn pose about its ground point, which leaves the cable
  // run's wave where it is, while sized() moves its phase. The camera carries the size instead.
  const mul3 = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
  const bez3 = (p0, p1, p2, p3, f) => { const u = 1 - f, a = u * u * u, b = 3 * u * u * f, c = 3 * u * f * f, d = f * f * f; return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2]]; };
  const len3 = (v) => Math.hypot(v[0], v[1], v[2]);
  function coilPt(s, P, CF) {
    const c = CF.coil, br = P.reduced ? 0 : Math.sin(P.t * 1.6) * 0.012, sw = 1 + (P.swell || 0), yaw = P.yaw || 0;
    if (s > 1) return coilRise(s, P, CF);
    if (s < 0) {
      const th0 = -c.turns * TAU + yaw * 0.35, f = -s / CF.tail.len;
      const o = [Math.sin(th0), 0, Math.cos(th0)], bk = [-Math.cos(th0), 0, Math.sin(th0)];
      const p0 = [c.R0 * o[0], c.y0, c.R0 * o[2]];
      const flick = (P.reduced ? 0.3 : 1) * Math.sin(P.t * 2.1 + 0.7) * 2.6 * f * f;
      const q = bez3(p0, add3(p0, mul3(bk, 7)), add3(add3(p0, mul3(bk, 9)), add3(mul3(o, 9), [0, -0.6, 5])), add3(add3(p0, mul3(bk, 6)), add3(mul3(o, 19), [0, -1.4 + flick, 12])), f);
      return { p: q, w: lerp(c.w0, c.w0 * 0.3, f) * sw };
    }
    const th = -(1 - s) * c.turns * TAU + yaw * (0.35 + 0.65 * s), R = lerp(c.R0, c.R1, s);
    return { p: [R * Math.sin(th), lerp(c.y0, c.y1, s) * (1 + br), R * Math.cos(th)], w: lerp(c.w0, c.w1, s) * sw };
  }
  function bodyPts(P, CF) {
    const out = [], s0 = -CF.tail.len, s1 = 1.1;
    for (let i = 0; i <= BODY_N; i++) {
      const s = s0 + (s1 - s0) * (i / BODY_N);
      let a = coilPt(s, P, CF);
      if (P.cab && P.blend > 0) { const b = cablePt(s, P, CF), f = P.blend; a = { p: lerp3(a.p, b.p, f), w: lerp(a.w, b.w, f) }; }
      out.push(a);
    }
    return out;
  }
  function neckCtl(R, H, P, CF) {
    const collar = R.collar, yaw = P.yaw || 0, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const hd = H.hd, side = hd.kind === 'side';
    const dl = side ? norm3([hd.p[0], 0, hd.p[2] * 0.6]) : [0, 0, 1];
    const rr = CF.collarR * 0.42;
    const root = add3(collar, yawV([dl[0] * rr, 2.6, dl[2] * rr + (side ? 0 : 1)], cy, sy));
    const X = H.off ? H.homeX : H.xf;
    const sock = xfP(X, [-4.2, 1.6, 0]);
    const p1 = add3(root, yawV(side ? [dl[0] * 12, Math.max(1.5, hd.p[1] * 0.3), dl[2] * 12 + 3] : [0, 8, 1.5], cy, sy));
    const p2 = add3(sock, add3(mul3(X.a, -9 * X.sc * 0.62), [0, -7, 0]));
    return [root, p1, p2, sock];
  }
  function jawXF(xf, th) {
    const c = Math.cos(th), s = Math.sin(th), hb = -2.0, F = xf.a, Uv = xf.b;
    const A = [c * F[0] - s * Uv[0], c * F[1] - s * Uv[1], c * F[2] - s * Uv[2]];
    const B = [s * F[0] + c * Uv[0], s * F[1] + c * Uv[1], s * F[2] + c * Uv[2]];
    const o = [xf.o[0] + xf.sc * (-hb * s * F[0] + hb * (1 - c) * Uv[0]), xf.o[1] + xf.sc * (-hb * s * F[1] + hb * (1 - c) * Uv[1]), xf.o[2] + xf.sc * (-hb * s * F[2] + hb * (1 - c) * Uv[2])];
    return { o, a: A, b: B, c: xf.c, sc: xf.sc };
  }
  function haloFrame(R, P) {
    const mid = R.heads.find((H) => H.hd.kind === 'front'), yaw = P.yaw || 0;
    const ctr = xfP(mid.homeX, [-10, 9, 0]);
    const X = [Math.cos(yaw), 0, -Math.sin(yaw)], tilt = 0.22;
    const N0 = [Math.sin(yaw), 0, Math.cos(yaw)];
    const Y = norm3(add3(mul3([0, 1, 0], Math.cos(tilt)), mul3(N0, -Math.sin(tilt))));
    return { ctr, X, Y, N: cross3(X, Y), R: 54 };
  }
  function haloSegXF(Hf, q, rot) {
    const a = rot + (q * TAU) / 12, ca = Math.cos(a), sa = Math.sin(a);
    const A = add3(mul3(Hf.X, ca), mul3(Hf.Y, sa)), B = add3(mul3(Hf.X, -sa), mul3(Hf.Y, ca));
    return { o: Hf.ctr, a: A, b: B, c: Hf.N, sc: Hf.R };
  }
  // A bone's matrix (the header's {m, w: null}): local (world units) to the camera's (X, Y, Z) at K world
  // units a design unit, through the camera's rows (rowsOf: pj's X row, its up row, its depth row, 9 numbers);
  // A, B, N the bone's axes in design units a local unit times K (unit for a rigid bone; a stretched one's
  // scaled), O its origin. In scalars: hitBoss evaluates every bone of the pose on each test (the cost of
  // ruling C10-N13 A2), so nothing here builds a vector it can do without.
  const rowsOf = (C) => [C.oc, 0, C.os, C.os * C.sp, C.cp, -C.oc * C.sp, -C.os * C.cp, C.sp, C.oc * C.cp];
  function hyM(Rw, K, yh, ox, oy, oz, ax, ay, az, bx, by, bz, nx, ny, nz) {
    return { m: [
      Rw[0] * ax + Rw[1] * ay + Rw[2] * az, Rw[0] * bx + Rw[1] * by + Rw[2] * bz, Rw[0] * nx + Rw[1] * ny + Rw[2] * nz, K * (Rw[0] * ox + Rw[1] * oy + Rw[2] * oz),
      -(Rw[3] * ax + Rw[4] * ay + Rw[5] * az), -(Rw[3] * bx + Rw[4] * by + Rw[5] * bz), -(Rw[3] * nx + Rw[4] * ny + Rw[5] * nz), K * yh - K * (Rw[3] * ox + Rw[4] * oy + Rw[5] * oz),
      Rw[6] * ax + Rw[7] * ay + Rw[8] * az, Rw[6] * bx + Rw[7] * by + Rw[8] * bz, Rw[6] * nx + Rw[7] * ny + Rw[8] * nz, K * (Rw[6] * ox + Rw[7] * oy + Rw[8] * oz),
    ], w: null };
  }
  const rigid = (Rw, K, yh, xf) => hyM(Rw, K, yh, xf.o[0], xf.o[1], xf.o[2], xf.a[0], xf.a[1], xf.a[2], xf.b[0], xf.b[1], xf.b[2], xf.c[0], xf.c[1], xf.c[2]);
  // a stretched piece from a to b: x along it, stretched by its length over its rest length Lr; y and z
  // across it (z level, y = z x x), scaled by its width over its rest width (sw)
  function stretched(Rw, K, yh, a, b, Lr, sw) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.sqrt(dx * dx + dy * dy + dz * dz), l = L || 1;
    const X0 = dx / l, X1 = dy / l, X2 = dz / l;
    // Z = X x (0, 1, 0), else X x (1, 0, 0) when X is near the vertical; then y = Z x X
    let Z0 = -X2, Z1 = 0, Z2 = X0;
    if (Math.sqrt(Z0 * Z0 + Z2 * Z2) < 0.1) { Z0 = 0; Z1 = X2; Z2 = -X1; }
    const zl = Math.sqrt(Z0 * Z0 + Z1 * Z1 + Z2 * Z2) || 1;
    Z0 /= zl; Z1 /= zl; Z2 /= zl;
    const f = L / Lr;
    return hyM(Rw, K, yh, a[0], a[1], a[2], X0 * f, X1 * f, X2 * f, (Z1 * X2 - Z2 * X1) * sw, (Z2 * X0 - Z0 * X2) * sw, (Z0 * X1 - Z1 * X0) * sw, Z0 * sw, Z1 * sw, Z2 * sw);
  }
  // the necks' four pieces end at these fractions of the drawn neck (0.42 of it for a flying head's stump)
  const NECK_U = [0, 0.25, 0.5, 0.75, 1];
  const neckWAt = (CF, H, u) => { const m = H.hd.braid && !H.off ? 1.05 : 1; return lerp(CF.neckW[0] * m, CF.neckW[1] * m, u); };
  // the rest pose the stretched pieces are measured from: the body at its world origin, at t 0, unturned,
  // on its spire, every head home (the module's qaRest, the same pose)
  const REST = new Map();
  function restOf(CF) {
    if (REST.has(CF)) return REST.get(CF);
    const P = { x: 0, G: 0, k: 1, t: 0, yaw: 0, reduced: false, blend: 0, cab: null, heads: [] }, R = rig(P, CF), S = bodyPts(P, CF);
    const tube = Array.from({ length: 42 }, (_, j) => ({ L: len3(sub3(S[2 * j + 2].p, S[2 * j].p)), w: S[2 * j + 1].w }));
    const necks = R.heads.map((H) => {
      const c = neckCtl(R, H, P, CF);
      return [0, 1, 2, 3].map((j) => ({ L: len3(sub3(bez3(...c, NECK_U[j + 1]), bez3(...c, NECK_U[j]))), w: neckWAt(CF, H, (NECK_U[j] + NECK_U[j + 1]) / 2) }));
    });
    const out = { tube, necks };
    REST.set(CF, out);
    return out;
  }
  // the bone ids, built once: the tubes', and each rig head's (heads 0-8 of the Overlord, 0-2 of the base form)
  const TUBE_IDS = Array.from({ length: 42 }, (_, j) => 'body_tube' + String(j).padStart(2, '0'));
  const headIds = (p) => ({ skull: p + 'skull', jaw: p + 'jaw', n: [0, 1, 2, 3].map((j) => p + 'n' + j) });
  const HEAD_IDS = { mega: ['body_h0', 'body_h1', 'body_h2', 'headL_', 'headM_', 'headR_', 'body_h6', 'body_h7', 'body_h8'].map(headIds), base: ['headL_', 'headM_', 'headR_'].map(headIds) };
  // The camera, and bones(part): one part's bones (BONES.hydra's order; null where the module draws none of
  // it), built when poseOfArt is first asked for that part's frames (ruling C10-N19 (2)). The rig is
  // evaluated once, by the first part asked for (or is derive's own, R0, where its sized pose is this
  // very pose: size M and the Overlord); the coil's samples only for the body. The camera is the rig's
  // own (rig: P.cam, else mkCam of the pose), read without the rig.
  const PART_OF_HEAD = { base: ['headL', 'headM', 'headR'], mega: ['body', 'body', 'body', 'headL', 'headM', 'headR', 'body', 'body', 'body'] };
  const NULLS = Object.fromEntries(Object.entries(BONES.hydra).map(([part, bs]) => [part, Object.fromEntries(Object.keys(bs).map((id) => [id, null]))]));
  function bonesOf(a, stage, R0) {
    const mega = !!a.mega, CF = mega ? OVER : HYDRA, P = a.pose, C = P.cam || mkCam(P.x, P.G, P.k, P.camO);
    const q = mega ? 1 : SIZE_MUL[a.size] / SIZE_MUL.M, K = q * C.k, yaw = P.yaw || 0, Rw = rowsOf(C), yh = C.yh;
    let R = R0 || null;
    const bones = (part) => {
      if (!Object.prototype.hasOwnProperty.call(BONES.hydra, part)) throw new RangeError(`boss-script: hydra has no part ${String(part)}`);
      if (!R) R = rig(P, CF);
      const rest = restOf(CF), out = { ...NULLS[part] };
      if (part === 'body') {
        const S = bodyPts(P, CF);
        for (let j = 0; j < 42; j++) out[TUBE_IDS[j]] = stretched(Rw, K, yh, S[2 * j].p, S[2 * j + 2].p, rest.tube[j].L, S[2 * j + 1].w / rest.tube[j].w);
        // the collar's frame: F = (cos -yaw, 0, sin -yaw), up, and F x up
        const fc = Math.cos(-yaw), fs = Math.sin(-yaw);
        out.body_collar = hyM(Rw, K, yh, R.collar[0], R.collar[1] + 0.6, R.collar[2], fc, 0, fs, 0, 1, 0, -fs, 0, fc);
        if (mega) out.body_halo = rigid(Rw, K, yh, haloSegXF(haloFrame(R, P), 0, (P.reduced ? 0.04 : 0.16) * P.t));
      }
      const names = mega ? HEAD_IDS.mega : HEAD_IDS.base, owner = mega ? PART_OF_HEAD.mega : PART_OF_HEAD.base, pt = [0, 0, 0, 0, 0];
      for (const H of R.heads) {
        if (owner[H.i] !== part) continue;
        const p = names[H.i];
        out[p.skull] = rigid(Rw, K, yh, H.xf);
        // the left head's jaw hangs loose in the critical stage (drawHead :1268)
        const hang = stage >= 3 && H.i === 0 ? 0.3 + (P.reduced ? 0 : 0.07 * Math.sin(P.t * 1.9)) : 0;
        out[p.jaw] = rigid(Rw, K, yh, jawXF(H.xf, Math.max(H.jaw * 0.5, hang)));
        const c = neckCtl(R, H, P, CF), frac = H.off ? 0.42 : 1;
        for (let j = 0; j <= 4; j++) pt[j] = bez3(c[0], c[1], c[2], c[3], NECK_U[j] * frac);
        for (let j = 0; j < 4; j++) {
          const r = rest.necks[H.i][j];
          out[p.n[j]] = stretched(Rw, K, yh, pt[j], pt[j + 1], r.L, neckWAt(CF, H, ((NECK_U[j] + NECK_U[j + 1]) * frac) / 2) / r.w);
        }
      }
      // the right head's snapped crest fin (the base form from stage 2; the Overlord's head 2's rides its skull)
      if (part === 'headR' && !mega && stage >= 2) out.headR_finBroken = rigid(Rw, K, yh, R.heads[2].xf);
      return out;
    };
    return { bones, cam: { ox: C.x, oy: C.G - C.yh * K, D: q * C.D, mn: 0.2, kz: 1 } };
  }

  // ---- the boss's answers -----------------------------------------------------------------------
  // The module-shaped pose (poseS, :3579-3584): t, the ground point x01 / groundY01, face and yaw, act,
  // phase, size (not in the mega form, which drawMega draws at its own 8.0 tank heights), and pose, the
  // scene's body pose P at the world frame (12,000 x 5,520 px, size M's scale; the Overlord's own). The
  // drawing side passes it to draw / drawMega as s.pose, with x = x01 w, groundY = groundY01 h, u, size
  // (the module's pass-through, drawPose, places and scales it there) and sets pose.hp, the fight's
  // health, and pose.reduced on a copy; the damage stage follows from it (with s.game the module's
  // gameS does all of it).
  function art(ctx, t, phase, size, mega) {
    const run = runAt(ctx.runs, t), B = baseAt(ctx, run, t);
    const P = assemble(B, (t - ctx.startAt) / 1000, overlaid(ctx, run, t, B));
    const out = { t: (t - ctx.startAt) / 1000, x01: P.x / VW, groundY01: P.G / VH, face: (P.yaw || 0) < 0 ? -1 : 1, yaw: P.yaw || 0, act: P.act, pose: toWorld(P, B.view === 'mega'), phase };
    if (!mega) out.size = size;
    out.mega = mega;
    return out;
  }
  // the pose at the world frame and the fight's size, its parts in the C9/C10 frames (the header)
  const placed = perArt((a) => {
    const mega = !!a.mega, CF = mega ? OVER : HYDRA;
    const P = sized(a.pose, mega ? 1 : SIZE_MUL[a.size] / SIZE_MUL.M);
    return { mega, P, R: rig(P, CF), idx: mega ? MEGA_HEADS : HEADS };
  });
  function derive(a, stage) {
    const { mega, P, R, idx } = placed(a), C = R.C, B = bonesOf(a, stage, P === a.pose ? R : null);
    const c = pj(C, R.collar[0], R.collar[1], R.collar[2]), up = pj(C, R.collar[0], R.collar[1] + 1, R.collar[2]);
    const body = { x01: c.x / FW, y01: c.y / FH, rot: Math.atan2(up.y - c.y, up.x - c.x), scale: c.s };
    const head = (i) => {
      const H = R.heads[i], f = xfP(H.xf, [1, 0, 0]), e = pj(C, f[0], f[1], f[2]);
      return { x01: H.op.x / FW, y01: H.op.y / FH, rot: Math.atan2(e.y - H.op.y, e.x - H.op.x), scale: H.op.s };
    };
    const facing = (a.yaw || 0) < 0 ? -1 : 1;
    const shape = mega ? 'mega-' : (P.blend >= 0.5 ? 'cable-' : '') + (P.heads.some((h) => h.off) ? 'swarm-' : '');
    return {
      x01: body.x01, y01: body.y01, r01: ((mega ? MEGA_TANKS : S_TANKS * SIZE_MUL[a.size]) * U) / 2 / FH, facing, plane: 'play', hidden: false,
      parts: { body, headL: head(idx[0]), headM: head(idx[1]), headR: head(idx[2]) },
      key: shape + (a.act || 'idle') + (facing < 0 ? '-l' : '-r'),
      bones: B.bones, cam: B.cam, clip: null,
    };
  }
  // The weak spot: the middle head's core (rigOf's H.core, :851), its circle round the gold diamond.
  // Double damage always and nothing in the art opens it more (spec 2.8; R16: exposure is in r01), so
  // it is never exposed; in phase 3 it flies loose with the head.
  function weak(a) {
    const { R, idx } = placed(a), H = R.heads[idx[1]];
    const w = xfP(H.xf, [9.6, 10.7, 0]), cp = pj(R.C, w[0], w[1], w[2]);
    return { x01: cp.x / FW, y01: cp.y / FH, r01: (CORE_R * H.hs) / FH, exposed: false };
  }
  return { plan, art, derive, weak };
})();

// ======================================================================================
// STORMWING (C9d): moved from boss-stormwing.js (P2 checkpoint, sha1
// 522526ac39b46bd325e1218b626e3a59a421fffc; line numbers are that file's). Its
// views pose the boss with a draw state s in the pixels of the approved frame,
// 874 x 402 (x and groundY in pixels, alt in hover units: one is 1/2.6 of size
// S's standing height); so does this, with the views' own pixel geometry, and
// then hands the pose over in frame fractions (ruling C9-F1): x01 = x / w and
// groundY01 = groundY / h exactly, alt as it is (a height in the view's own
// tank heights), vx (the sky raid's speed, px a second) in tank heights a
// second. The rig is moved only as far as it places the body frame, the wings,
// the collar battery's muzzles, the bomb bay and the chest turbine: the hull,
// the neck, the head, the legs, the tail, the light and the damage are the
// drawing's.
// ======================================================================================
IMPL.stormwing = (() => {
  const ARENA = BOSSES.stormwing.arena;
  const x01Of = (x) => (x - WB_FX) / FW;

  // ---- the module's helpers (:104-115, 130-135), as they are: its sm is the boss script's ease,
  // and its eIn is the square (the boss script's is the cube) ----
  const TAU = Math.PI * 2;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eInM = (k) => { k = c01(k); return k * k; };
  const pt = (p, a, l) => [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l];
  const mT = (x, y) => [1, 0, 0, 1, x, y];
  const mR = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
  const mMul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  const mAp = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
  const wrap = (t, P) => ((t % P) + P) % P;
  const wrapA = (a) => a - TAU * Math.round(a / TAU);

  // ---- the 3D core (:255-288; cam3 :489-507 without its light, which shades only). Frame space: x
  // forward (the snout), y DOWN, z the boss's left flank; 100 = its standing height ----
  const D3 = 520, ELEV = 0.15;
  const nrm3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function mm(A, B) {
    return [
      A[0] * B[0] + A[1] * B[4] + A[2] * B[8], A[0] * B[1] + A[1] * B[5] + A[2] * B[9], A[0] * B[2] + A[1] * B[6] + A[2] * B[10], A[0] * B[3] + A[1] * B[7] + A[2] * B[11] + A[3],
      A[4] * B[0] + A[5] * B[4] + A[6] * B[8], A[4] * B[1] + A[5] * B[5] + A[6] * B[9], A[4] * B[2] + A[5] * B[6] + A[6] * B[10], A[4] * B[3] + A[5] * B[7] + A[6] * B[11] + A[7],
      A[8] * B[0] + A[9] * B[4] + A[10] * B[8], A[8] * B[1] + A[9] * B[5] + A[10] * B[9], A[8] * B[2] + A[9] * B[6] + A[10] * B[10], A[8] * B[3] + A[9] * B[7] + A[10] * B[11] + A[11],
    ];
  }
  const mmm = (...Ms) => Ms.reduce((A, B) => mm(A, B));
  const mT3 = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z || 0];
  const mRx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
  const mRy = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0]; };
  const mRz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
  const ap3 = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
  const dr3 = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2], M[4] * p[0] + M[5] * p[1] + M[6] * p[2], M[8] * p[0] + M[9] * p[1] + M[10] * p[2]];
  function cam3(o) {
    const pv = o.pivot || [0, 0, 0];
    const Rf = mmm(mT3(pv[0], pv[1], pv[2]), mRy(o.yaw || 0), mRx(o.roll || 0), mRz(-(o.pitch || 0)), mT3(-pv[0], -pv[1], -pv[2]));
    const Rc = mm(mRx(-(o.elev == null ? ELEV : o.elev)), mRy(o.camYaw || 0));
    const C = { ox: o.ox || 0, oy: o.oy || 0, K: o.K || 1, D: o.D || D3, R: mm(Rc, Rf) };
    C.pc = (X, Y, Z) => { const p = C.D / Math.max(C.D * 0.12, C.D - Z); return { x: C.ox + X * p * C.K, y: C.oy + Y * p * C.K, z: Z, s: p }; };
    C.P = (q) => { const M = C.R; return C.pc(M[0] * q[0] + M[1] * q[1] + M[2] * q[2] + M[3], M[4] * q[0] + M[5] * q[1] + M[6] * q[2] + M[7], M[8] * q[0] + M[9] * q[1] + M[10] * q[2] + M[11]); };
    C.dir = (v) => nrm3(dr3(C.R, v));
    return C;
  }

  // ---- the rig (:921-1043), whole but its light and its damage stage: the body frame, the wings with
  // their vanes and nacelles, the legs, the tail, the neck and the head with its jaw, the collar
  // battery, the bomb bay ----
  const SIZE = { S: 1, M: 1.15, L: 1.3 };
  const BOSS_S = 4.0, UB = BOSS_S / 2.6;
  const tankU = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const NECK = {
    hover: [-1.25, -1.0, -0.7, -0.36], rest: [-1.2, -0.95, -0.62, -0.3], fly: [-0.62, -0.38, -0.18, -0.02],
    attack: [-1.02, -0.74, -0.38, -0.04], special: [-1.5, -1.32, -1.08, -0.84], move: [-1.12, -0.86, -0.56, -0.24],
  };
  const HEADREL = { hover: 0.42, rest: 0.4, fly: 0.12, attack: 0.36, special: 0.04, move: 0.3 };
  const TAILL = [12, 11, 10, 9, 8, 7.5];
  const VLEN = [50, 52, 46, 38, 30], VAT = [1, 0.8, 0.58, 0.36, 0.14];
  const Y34 = 0.32;
  const yawOf = (s) => (s.yaw != null ? s.yaw : s.face === -1 ? Math.PI - Y34 : Y34);
  const mid = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scl3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const crs3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
  const mS3 = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
  const mCols = (o, ex, ey, ez) => [ex[0], ey[0], ez[0], o[0], ex[1], ey[1], ez[1], o[1], ex[2], ey[2], ez[2], o[2]];
  // (:303-309) a bone: template x in [0, 1] runs from A to B; template y, z are unit axes round it
  function mBone(A, B, hint) {
    const d = sub3(B, A), L = len3(d) || 1e-6, ux = scl3(d, 1 / L);
    let ey = crs3(hint || [0, 0, 1], ux);
    if (len3(ey) < 1e-4) ey = crs3([0, 1, 0], ux);
    ey = nrm3(ey);
    return mCols(A, d, ey, crs3(ux, ey));
  }
  function rig(s) {
    const t = s.t || 0, red = !!s.reduced, act = s.act || 'idle', phase = s.phase || 1;
    const u = s.u > 0 ? s.u : 40;
    const K = (u * BOSS_S * (s.sizeK || SIZE[s.size] || 1) * (s.scale || 1)) / 106.3;
    const fly = act === 'fly';
    const altU = s.alt != null ? s.alt : (!fly && phase === 3) ? 0 : fly ? 2.1 : 0.85;
    const alt = (altU * u * UB) / K;
    let air = fly ? 1 : c01((alt - 3) / 14);
    if (s.legTuck != null) air = Math.max(air, c01(s.legTuck));
    const mo = red ? 0.5 : 1;
    const mode = act === 'special' ? 'special' : fly ? 'fly' : (alt < 2 ? 'rest' : 'hover');
    const nkey = act === 'special' ? 'special' : fly ? 'fly' : act === 'attack' ? 'attack' : act === 'move' ? 'move' : (alt < 2 ? 'rest' : 'hover');
    const freq = (fly ? 1.05 : 1.35) * (red ? 0.6 : 1);
    const ph = s.wing != null ? ((s.wing % 1) + 1) % 1 : (((t * freq) % 1) + 1) % 1;
    const bob = alt > 1 ? Math.sin(TAU * (ph + 0.2)) * (fly ? 2 : 3) * mo * air : 0;
    let pitch = fly ? -0.05 : mode === 'special' ? 0.2 : act === 'attack' ? 0.03 : mode === 'rest' ? 0.06 : 0.09;
    pitch += (s.pitch || 0) + (red ? 0 : 0.025 * Math.sin(t * 1.1));
    const hipY = -(50 + alt) + bob;
    const Mb = mMul(mT(0, hipY), mR(-pitch));
    const B = (x, y) => mAp(Mb, x, y);
    const R = { s, t, K, hipY, pitch, mode };
    R.yaw = yawOf(s);
    R.Mb3 = mm(mT3(0, hipY, 0), mRz(-pitch));
    const spread = c01(s.spread || 0), beatK = s.beat == null ? 1 : c01(s.beat);
    // wings: the side-on stroke + phi, the stroke out of the body plane round the long axis
    const wing = (sh, lag) => {
      const p = (((ph - lag) % 1) + 1) % 1;
      const st0 = p < 0.42 ? sm(p / 0.42) : 1 - sm((p - 0.42) / 0.58), st = 0.5 + (st0 - 0.5) * beatK;
      let a1, b, spr, nac, thrust, phi;
      if (mode === 'special') { a1 = -1.78 + (red ? 0 : 0.03 * Math.sin(t * 29 + lag * 9)); b = -0.38; spr = 1.12; nac = 2.0; thrust = 0.5; phi = 0.52; }
      else if (mode === 'rest') { a1 = -1.95 + 0.04 * Math.sin(t * 1.3 + lag * 5) * mo; b = -1.55; spr = 0.5; nac = 2.2; thrust = 0.14; phi = 0.16; }
      else {
        const amp = (fly ? 1 : 0.82) * (red ? 0.6 : 1), k = 0.5 + (st - 0.5) * amp;
        a1 = fly ? lerp(-1.62, -3.0, k) : lerp(-1.78, -2.88, k);
        b = -0.42 + 0.32 * Math.sin(TAU * p) * amp * beatK;
        spr = lerp(0.6, 1.0, st);
        nac = fly ? 3.02 : 1.72; thrust = fly ? 1 : 0.85;
        phi = fly ? 0.16 + 0.72 * k : 0.36 + 0.34 * k;
      }
      if (spread > 0) { a1 = lerp(a1, -1.66, spread); b = lerp(b, 0.02, spread); spr = lerp(spr, 1.25, spread); phi = lerp(phi, 1.0, spread); }
      a1 -= pitch;
      const a2 = a1 + b, E = pt(sh, a1, 24), Wr = pt(E, a2, 30);
      const vanes = [];
      for (let i = 0; i < 5; i++) vanes.push({ root: mid(E, Wr, VAT[i]), ang: a2 + 0.14 - spr * i * 0.36, len: VLEN[i] });
      return { S: sh, E, Wr, a1, a2, vanes, nacA: nac - (fly ? pitch : 0), thrust, phi };
    };
    R.wingN = wing(B(5, -22), 0);
    R.wingF = wing(B(5, -22), 0.045);
    // legs: hang in the air, IK-planted on the ground, blended in between
    const leg = (hb, side) => {
      const H = B(hb[0], hb[1]);
      const sw = red ? 0 : 0.07 * Math.sin(t * 1.4 + side * 1.7);
      const A = fly || air >= 1 ? [2.25, 2.78, 2.98, 2.5] : [1.0 + sw, 2.15 + sw, 1.3 + sw, 0.75];
      const A2 = [2.25, 2.78, 2.98, 2.5];
      const tk2 = c01(s.legTuck || 0);
      const ap = A.map((a, i) => lerp(a, A2[i], tk2) - pitch * 0.6);
      let Kn = pt(H, ap[0], 20), Hk = pt(Kn, ap[1], 19), Bl = pt(Hk, ap[2], 12), toe = ap[3];
      if (air < 1) {
        const hx = H[0] + (side ? -9 : 1);
        const hockT = [hx - 2, -13], ballT = [hx + 3, -2.4];
        const dx = hockT[0] - H[0], dy = hockT[1] - H[1];
        const d = clamp(Math.hypot(dx, dy), 2, 38.9), a = Math.atan2(dy, dx);
        const ca = clamp((400 + d * d - 361) / (40 * d), -1, 1);
        const knP = pt(H, a - Math.acos(ca), 20);
        const hkP = pt(knP, Math.atan2(hockT[1] - knP[1], hockT[0] - knP[0]), 19);
        Kn = mid(knP, Kn, air); Hk = mid(hkP, Hk, air); Bl = mid(ballT, Bl, air); toe = lerp(0.02, toe, air);
      }
      return { H, Kn, Hk, Bl, toe };
    };
    R.legN = leg([4, 13], 0);
    R.legF = leg([-4, 12], 1);
    // tail: curls (tailCurl), sways through depth, never under the ground
    {
      const base = B(-34, 2);
      let ang = (fly ? 3.04 : mode === 'rest' ? 2.42 : 2.6) - pitch, psi = 0;
      const curl = fly ? [0.01, 0.01, 0, -0.01, -0.02, -0.02] : mode === 'rest' ? [0.1, 0.15, 0.2, 0.25, 0.25, 0.2] : [-0.04, 0.02, 0.1, 0.15, 0.2, 0.2];
      const tc = s.tailCurl || 0, P = [[base[0], base[1], 0]];
      for (let i = 0; i < 6; i++) {
        ang += curl[i] + mo * (fly ? 0.07 : 0.09) * Math.sin(t * (fly ? 3 : 1.6) - i * 0.7) + tc * 0.2;
        psi += (red ? 0.02 : 0.06 * Math.sin(t * 1.25 - i * 0.55)) + (s.tailYaw || 0) / 6;
        const q = P[i], L = TAILL[i];
        const n = [q[0] + Math.cos(ang) * Math.cos(psi) * L, q[1] + Math.sin(ang) * L, q[2] + Math.cos(ang) * Math.sin(psi) * L];
        if (n[1] > -1.6) n[1] = -1.6;
        P.push(n);
      }
      R.tail = P;
    }
    // neck + head (the head leads a turn: headYaw)
    {
      const NA = NECK[nkey].map((a, i) => a - pitch + mo * 0.05 * Math.sin(t * 1.3 + i * 0.5) + (s.neckBend || 0) * ((i + 1) / 4));
      const hy = s.headYaw || 0, b0 = B(30, -18), N = [[b0[0], b0[1], 0]];
      for (let i = 0; i < 4; i++) {
        const ps = (hy * (i + 1)) / 6, q = N[i], a = NA[i];
        N.push([q[0] + Math.cos(a) * Math.cos(ps) * 9.5, q[1] + Math.sin(a) * 9.5, q[2] + Math.cos(a) * Math.sin(ps) * 9.5]);
      }
      R.neck = N;
      const ha = NA[3] + HEADREL[nkey] + (s.headAim || 0);
      R.Mh = mmm(mT3(N[4][0], N[4][1], N[4][2]), mRy(hy), mRz(ha), mS3(0.92, 0.92, 0.92));
      const jaw0 = { special: 0.62, attack: 0.46, fly: 0.12, move: 0.16 }[act] || 0.06;
      R.jaw = s.jaw != null ? s.jaw : jaw0 + (red ? 0 : 0.03 * Math.sin(t * 0.9));
    }
    // collar battery (Broadside): five barrels fanned from the chest, side by side in depth
    {
      const pv = B(36, -6);
      const base = (s.aim != null ? s.aim : act === 'attack' ? 0.42 : 0.28) - pitch;
      R.barrels = [];
      for (let i = 0; i < 5; i++) {
        const a = s.barrels && s.barrels[i] != null ? s.barrels[i] : base + (i - 2) * 0.21;
        const rc = s.recoil ? c01(s.recoil[i] != null ? s.recoil[i] : s.recoil) : 0;
        const p0 = pt(pv, a, 4), p1 = pt(pv, a, 19.5 - rc * 5), z = (i - 2) * 3;
        R.barrels.push({ a, p0: [p0[0], p0[1], z], p1: [p1[0], p1[1], z], rc, d: [Math.cos(a), Math.sin(a), 0] });
      }
    }
    R.bay = c01(s.bay || 0);
    return R;
  }
  // The bone frames (the header; the module's qaFrames builds the same): Fb, bone-local world units to
  // frame units, for every bone, null where the module draws none of it. A rigid bone's frame is the
  // piece's own scaled by 1 / K0 (K0 = K / s.scale, frame units to world units at the form's size); a
  // stretched one's (a neck, tail, leg or barrel piece, an arm bone: mBone from its first point to its
  // last) scales x by 1 / (L0 K0) as well, L0 its rest length (the barrel's 15.5 with no recoil); a jet
  // vane is a plate: its template's frame (Mv, with the broken vane's shorter length) with x by 1 / (len
  // K0), y by 1 / K0 and z by 0
  const sc3 = (M, kx, ky, kz) => mm(M, mS3(kx, ky, kz));
  // the open throat's frame (ruling C10-N22 (1); the module's throatFrame): a plate on three of its corners,
  // the snout's two (head template [3, 4] and [36, 2.6]) and the jaw's tip ([30, -1] on the jaw, which turns by
  // the jaw about [2, 5]), each held where it stands at the special's jaw (THROAT_JAW): A, an affine map of the
  // head's plane with A(r_i) = c_i, then the head's frame Mh, x and y by kh and z by 0; the fourth corner (the
  // jaw's root) moves in it
  const THROAT_JAW = 0.62;
  function throatFrame(Mh, jaw, kh) {
    const tip = (J) => [2 + 30 * Math.cos(J) + Math.sin(J), 5 + 30 * Math.sin(J) - Math.cos(J)];
    const r0 = [3, 4], r1 = [36, 2.6], r2 = tip(THROAT_JAW), c2 = tip(jaw);
    // A's linear part [r1 - r0, c2 - r0] inv([r1 - r0, r2 - r0]); A(r0) = r0
    const ax = r1[0] - r0[0], ay = r1[1] - r0[1], bx = r2[0] - r0[0], by = r2[1] - r0[1], cx = c2[0] - r0[0], cy = c2[1] - r0[1];
    const det = ax * by - bx * ay, i00 = by / det, i01 = -bx / det, i10 = -ay / det, i11 = ax / det;
    const L00 = ax * i00 + cx * i10, L01 = ax * i01 + cx * i11, L10 = ay * i00 + cy * i10, L11 = ay * i01 + cy * i11;
    const A = [L00, L01, 0, r0[0] - L00 * r0[0] - L01 * r0[1], L10, L11, 0, r0[1] - L10 * r0[0] - L11 * r0[1], 0, 0, 1, 0];
    return sc3(mm(Mh, A), kh, kh, 0);
  }
  function swFrames(R, mega, stage, K0) {
    const k = 1 / K0, F = {}, Mb3 = R.Mb3, kh = k / 0.92;
    const rigid = (M) => sc3(M, k, k, k), str = (M, L0) => sc3(M, k / L0, k, k);
    F.body_hull = rigid(Mb3);
    for (let i = 0; i < 4; i++) F['body_neck' + i] = str(mBone(R.neck[i], R.neck[i + 1], [0, 0, 1]), 9.5);
    F.body_head = sc3(R.Mh, kh, kh, kh);
    F.body_jaw = sc3(mmm(R.Mh, mT3(2, 5, 0), mRz(R.jaw)), kh, kh, kh);
    F.body_throat = R.jaw > 0.05 ? throatFrame(R.Mh, R.jaw, kh) : null;
    for (let i = 0; i < 6; i++) F['body_tail' + i] = str(mBone(R.tail[i], R.tail[i + 1], [0, 0, 1]), TAILL[i]);
    {
      // the tail fin (the module's buildBoss): its plates' frame at the tail's tip, bent from stage 2
      const a = R.tail[5], b = R.tail[6], ux = nrm3(sub3(b, a)), ey = nrm3(crs3([0, 0, 1], ux));
      let M = mCols(b, ux, ey, crs3(ux, ey));
      if (stage >= 2) M = mm(M, mRx(0.55));
      F.body_tailFin = sc3(M, k, k, 0);
    }
    for (const [Lg, sgn, id] of [[R.legN, 1, 'body_legL'], [R.legF, -1, 'body_legR']]) {
      const z0 = sgn * 9, zk = sgn * 10.5;
      const H = [Lg.H[0], Lg.H[1], z0], Kn = [Lg.Kn[0], Lg.Kn[1], zk], Hk = [Lg.Hk[0], Lg.Hk[1], zk], Bl = [Lg.Bl[0], Lg.Bl[1], zk];
      F[id + 'thigh'] = str(mBone(H, Kn, [0, 0, 1]), 20);
      F[id + 'shin'] = str(mBone(Kn, Hk, [0, 0, 1]), 19);
      F[id + 'foot'] = str(mBone(Hk, Bl, [0, 0, 1]), 12);
      F[id + 'toes'] = rigid(mm(mT3(Bl[0], Bl[1], Bl[2]), mRz(Lg.toe)));
    }
    for (let i = 0; i < 5; i++) { const b = R.barrels[i]; F['body_barrel' + i] = str(mBone(b.p0, b.p1, [0, 0, 1]), 15.5); }
    for (const [sgn, id] of [[1, 'body_bayDoorL'], [-1, 'body_bayDoorR']]) F[id] = R.bay > 0.01 ? rigid(mmm(Mb3, mT3(-14, 17.6, sgn * 5.2), mRx(-sgn * (Math.PI / 2) + sgn * R.bay * 1.25))) : null;
    const pa = R.s.podAim == null ? 0.32 : R.s.podAim;
    for (const [sgn, id] of [[1, 'body_podL'], [-1, 'body_podR']]) F[id] = mega ? rigid(mmm(Mb3, mT3(24, 11, sgn * 22.5), mRz(pa))) : null;
    for (const [W, sgn, p] of [[R.wingN, 1, 'wingL'], [R.wingF, -1, 'wingR']]) {
      const P = wingPlane(W, sgn), Mw = P.Mw, nOut = dr3(Mw, [0, 0, sgn]);
      F[p + '_upper'] = str(mBone(P.S3, P.E3, nOut), Math.sqrt(576.25));
      F[p + '_fore'] = str(mBone(P.E3, P.Wr3, nOut), 30);
      F[p + '_wingx'] = mega ? rigid(mmm(Mw, mT3(W.Wr[0] - W.S[0], W.Wr[1] - W.S[1], sgn * 0.5), mRz(W.a2))) : null;
      for (let i = 0; i < 5; i++) {
        const v = W.vanes[i], broke = (stage >= 1 && sgn > 0 && i === 2) || (stage >= 3 && sgn > 0 && i === 4);
        F[p + '_vane' + i] = stage >= 2 && sgn < 0 && i === 3 ? null
          : sc3(mmm(Mw, mT3(v.root[0] - W.S[0], v.root[1] - W.S[1], -sgn * (0.9 + i * 0.85)), mRz(v.ang), mS3(v.len * (broke ? 0.64 : 1), 1, 1)), k / v.len, k, 0);
      }
      const Ec = add3(P.E3, scl3(nOut, 4.2));
      F[p + '_nacelle'] = rigid(mm(mT3(Ec[0], Ec[1], Ec[2]), mRz(W.nacA)));
    }
    return F;
  }
  // bossCam (:1442-1450), its dim, light and seam left to the shading
  const bossCam = (R, s) => cam3({ ox: s.x || 0, oy: s.groundY || 0, K: R.K, D: s.camD, yaw: R.yaw, roll: s.roll || 0, pivot: [0, R.hipY, 0], elev: s.elev, camYaw: s.camYaw || 0 });
  // the wing-plane frame (:1726-1731): the shoulder S3, the elbow E3, the wrist Wr3, the plane's Mw
  function wingPlane(W, sgn) {
    const a = -sgn * W.phi, S3 = [W.S[0], W.S[1], sgn * 13];
    const Mw = mm(mT3(S3[0], S3[1], S3[2]), mRx(a));
    const inP = (p, dz) => ap3(Mw, [p[0] - W.S[0], p[1] - W.S[1], dz || 0]);
    return { S3, Mw, E3: inP(W.E, sgn * 0.5), Wr3: inP(W.Wr, sgn * 0.5) };
  }
  // the mega's pose extras (:1821-1824): wings a little spread, legs tucked, twice size S
  const megaS = (s) => Object.assign({ sizeK: 2, legTuck: 1, spread: 0.32 }, s, { alt: s.alt != null ? s.alt : 0.55 });
  // bossInfo (:1451-1467): the muzzles (collar battery) and the bomb bay
  const muzzlesOf = (R, C) => R.barrels.map((b) => C.P(b.p1));
  const bayOf = (R, C) => C.P(ap3(R.Mb3, [-5, 19, 0]));

  // ---- the views' ground and frame (groundFn :2177-2194, with the arena's ground as o.ground) ----
  const VW = 874, VH = 402, U0 = tankU(VW, VH);
  function defaultGround(w, h, view) {
    const base = view === 'minion' || view === 'mega' ? 0.89 : 0.86;
    const mound = view === 'p1' || view === 'p3' ? 0.035 : view === 'p2' ? 0.015 : 0;
    const wav = view === 'sizes' || view === 'minion' ? 0 : 1;
    return (x) => {
      const k = x / w;
      return h * (base - mound * Math.exp(-Math.pow((k - 0.5) / 0.1, 2)) + wav * (0.008 * Math.sin(k * 11 + 0.6) + 0.005 * Math.sin(k * 29 + 2.1)));
    };
  }
  const groundFn = (w, h, view) => {
    const def = defaultGround(w, h, view);
    return (x) => {
      const v = +groundY01(ARENA, clamp(x / w, 0, 1));
      if (!finite(v)) return def(x);
      return v > 1.5 ? v : v * h;
    };
  };
  const G = { p1: groundFn(VW, VH, 'p1'), p2: groundFn(VW, VH, 'p2'), p3: groundFn(VW, VH, 'p3'), mega: groundFn(VW, VH, 'mega') };
  const GW = groundFn(FW, FH, 'p1');                                   // the same ground at the world frame
  const YL = Math.PI - Y34, YR = Y34;

  // ---- the views' loops, each attack beat held as a stand (the base the beats are laid over) ----
  // viewP1 (P1.boss :3140-3167, a 10 s loop): it hovers over the citadel, drifting, and turns through
  // its front 3/4 view to face each side (4.0-5.0, 9.0-10.0)
  const TURN_P1 = (e, d) => ({ hop: e * 0.3, headYaw: d * 0.5 * e, tailYaw: -d * 0.6 * e, roll: d * 0.1 * e, spread: 0.45 * e });
  function baseP1(lt) {
    let yaw = YL, act = 'idle', hop = 0, headYaw = 0, tailYaw = 0, roll = 0, spread = 0;
    const tr = (a, b, y0, y1) => {
      const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0);
      yaw = lerp(y0, y1, sm(q)); act = 'move';
      ({ hop, headYaw, tailYaw, roll, spread } = TURN_P1(e, d));
    };
    if (lt < 4.0) yaw = YL;
    else if (lt < 5.0) tr(4.0, 5.0, YL, YR);
    else if (lt < 9.0) yaw = YR;
    else tr(9.0, 10.0, YR, YL);
    const x = VW * 0.5 + Math.sin((TAU * lt) / 10) * VW * 0.025;
    return { x, groundY: G.p1(x), yaw, headYaw, tailYaw, roll, spread, act, alt: 0.95 + hop, charge: 0 };
  }
  // viewP2 (P2.setup's path :3215-3221, P2.boss :3275-3290, a 12 s loop): true flight round the arena,
  // the near pass in front going right (low), the far pass behind going left; it faces along its path
  // and banks into each turn; the Winglings' roar at 0.2-1.3. Its bomb bay is the Carpet Bomb's.
  const path = (lt) => {
    const ph = (TAU * lt) / 12, sn = Math.sin(ph);
    const x = VW * 0.5 - VW * 0.42 * Math.cos(ph), y = VH * (0.38 + 0.08 * sn);
    const vx = VW * 0.42 * sn * (TAU / 12), vy = VH * 0.08 * Math.cos(ph) * (TAU / 12);
    return { x, y, vx, vy, near: 0.5 + 0.5 * sn };
  };
  const yawAtP2 = (q) => Math.atan2(0.5 * Math.cos(q), Math.sin(q));
  function baseP2(lt) {
    const p = path(lt), near = p.near, ph = (TAU * lt) / 12;
    let dy = yawAtP2(ph + 0.02) - yawAtP2(ph - 0.02);
    if (dy > Math.PI) dy -= TAU; if (dy < -Math.PI) dy += TAU;
    const rate = dy / 0.04;
    const yaw = yawAtP2(ph), roll = clamp(-rate * 0.17, -0.45, 0.45), climb = 0.12 * clamp(Math.abs(rate) - 0.5, 0, 1.5);
    const roar = lt > 0.2 && lt < 1.3;
    const scale = 0.78 + 0.22 * near, gy = G.p2(p.x), K = (U0 * BOSS_S * scale) / 100;
    return { x: p.x, groundY: gy, yaw, roll, headYaw: clamp(rate * 0.1, -0.45, 0.45), tailYaw: clamp(-rate * 0.15, -0.5, 0.5), act: 'fly',
      alt: (gy - p.y - 50 * K) / (U0 * UB), scale, dim: 0.55 * (1 - near), bay: 0, vx: p.vx, jaw: roar ? 0.55 : null, charge: roar ? 0.8 : 0, pitch: climb };
  }
  // the bomb bay (:3285): its doors open over 2.5-4.1 of the run, the bombs leave at 2.95 + 0.25 k
  const bayAt = (lt) => (lt > 2.5 && lt < 4.1 ? sm((lt - 2.5) / 0.3) * (1 - sm((lt - 3.8) / 0.3)) : 0);
  // viewP3 (P3.boss :3423-3440, a 12 s loop): it lands hard on the citadel (0-1.4, the squash to
  // 1.75), stands, turns to the right (6.0-6.8) and back (10.2-11.0), and lifts for the next landing
  const TURN_P3 = (e, d) => ({ hop: 0.12 * e, headYaw: d * 0.5 * e, tailYaw: -d * 0.6 * e, spread: 0.4 * e });
  function baseP3(lt) {
    let alt = 0, act = 'idle', yaw = YL, headYaw = 0, tailYaw = 0, spread = 0;
    if (lt < 1.4) { alt = 1.5 * (1 - eInM(lt / 1.4)); act = 'move'; }
    else if (lt < 1.75) alt = -0.08 * Math.sin(Math.PI * (lt - 1.4) / 0.35);
    if (lt >= 11) { alt = 1.5 * sm((lt - 11) / 1.0); act = 'move'; }
    const tr = (a, b, y0, y1) => {
      const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0);
      yaw = lerp(y0, y1, sm(q)); act = 'move';
      const T = TURN_P3(e, d);
      alt = Math.max(alt, T.hop); headYaw = T.headYaw; tailYaw = T.tailYaw; spread = T.spread;
    };
    if (lt < 6.0) yaw = YL; else if (lt < 6.8) tr(6.0, 6.8, YL, YR); else if (lt < 10.2) yaw = YR; else if (lt < 11.0) tr(10.2, 11.0, YR, YL); else yaw = YL;
    const x = VW * 0.5;
    return { x, groundY: G.p3(x), yaw, headYaw, tailYaw, spread, act, alt, charge: 0 };
  }
  // viewMega (PG.setup :3682, PG.mega :3717-3729, a 12 s loop): TEMPEST STORMWING hovers over the
  // stage's middle and turns slowly to the right (5.4-6.9) and back (10.4-11.9)
  const GY0 = Math.min(G.mega(VW * 0.5), VH * 0.92);
  const TURN_MEGA = (e, d) => ({ headYaw: d * 0.45 * e, tailYaw: -d * 0.5 * e, spread: 0.32 + 0.4 * e });
  function baseMega(lt) {
    let yaw = YL, headYaw = 0, tailYaw = 0, act = 'idle', spread = 0.32;
    const tr = (a, b, y0, y1) => {
      const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0);
      yaw = lerp(y0, y1, sm(q)); act = 'move';
      ({ headYaw, tailYaw, spread } = TURN_MEGA(e, d));
    };
    if (lt < 5.4) yaw = YL; else if (lt < 6.9) tr(5.4, 6.9, YL, YR); else if (lt < 10.4) yaw = YR; else tr(10.4, 11.9, YR, YL);
    return { x: VW * 0.5, groundY: GY0, yaw, headYaw, tailYaw, spread, podAim: 0.3, charge: 0, act, alt: 0.55 };
  }
  const BASE = { p1: baseP1, p2: baseP2, p3: baseP3, mega: baseMega };
  const PERIOD = { p1: 10, p2: 12, p3: 12, mega: 12 };

  // ---- the attacks ------------------------------------------------------------------------------
  const WEAPONS = { broadside: 'broadside', carpet_bomb: 'carpet', chain_lightning: 'chain', railstorm: 'rail' };
  // Broadside (P1.setup :3116-3135, P1.boss :3155-3164): the collar battery charges from 1.5 s before
  // it fires (2.1 to the left, 7.1 to the right), five storm shells 0.07 s apart, each 0.95 + 0.03 i s
  // in the air, the first landing 0.95 s after the fire; the barrels recoil to 0.8 s after it
  const VOLLEY = { [-1]: 2.1, [1]: 7.1 };
  const vBeat = (fire) => ({ fire, a0: fire - 1.5, ai: fire + 0.95, aE: fire + 0.8 });
  // Railstorm (PG.setup :3704, PG.mega :3722-3726): the pods lock on (1.35, 7.35), fire 1.5 s later,
  // the first rail-shell landing 0.3 s after, the pods easing back by 0.9 s after the fire
  const RAIL = { [-1]: { lock: 1.35, fire: 2.85 }, [1]: { lock: 7.35, fire: 8.85 } };
  const rBeat = (V) => ({ fire: V.fire, a0: V.lock, ai: V.fire + 0.3, aE: V.fire + 0.9 });
  // the turns the facing beats make (P1's 1.0 s, the mega's 1.5 s, for the whole swing YL <-> YR)
  const TURN = { p1: { d: 1.0, terms: TURN_P1 }, mega: { d: 1.5, terms: TURN_MEGA } };
  // Carpet Bomb (P2.setup :3224-3234, P2.boss :3285): its strip shows 1.5 s before the first bomb
  // lands (2.07; the bombs leave the bay at 2.95 + 0.25 k, k < 4, and fall 0.62 s), the bay closed
  // again by 4.1
  const RUN = { rt: [2.95, 3.2, 3.45, 3.7], fall: 0.62, a0: 2.95 + 0.62 - 1.5, ai: 2.95 + 0.62, aE: 4.1 };
  // Chain Lightning (P3.setup :3393-3396, P3.boss :3435-3437): the horns charge over the 1.5 s before
  // the strike and the head stays thrown up 0.7 s after it
  const CHAIN = { span: 1.5, after: 0.7 };

  // the five circles of each target's Broadside fan, grouped as the server lays them (attacks.js
  // markersFor: five a target, side by side), each fan's side of the stage, barrel i aimed at the
  // i-th farthest (the art's xs: 0.03 first on the left, 0.97 on the right)
  function fansOf(markers) {
    const out = [];
    for (let i = 0; i < markers.length; i += 5) {
      const xs = markers.slice(i, i + 5).map((m) => x01Of(m.x));
      const side = xs.reduce((q, x) => q + x, 0) / xs.length < 0.5 ? -1 : 1;
      out.push({ side, xs: xs.slice().sort((p, q) => (side < 0 ? p - q : q - p)) });
    }
    return out;
  }
  // P1.setup (:3120-3135): three passes, each aiming barrel i at its circle through the muzzle the
  // last pass's angles give, the shell 0.95 + 0.03 i s in the air under gravity 1.7 h. At the world
  // frame, from the boss at its world scale (ruling C9-F1; the views' camera ease is the fight
  // camera's). DERIVED (the art only aims ahead of it): never past straight down or up, so a fan
  // behind a flying boss (the sky raid's substitute) is fired straight down.
  function aimFan(sw, xs, face) {
    const g = FH * 1.7;
    let angs = [0.1, 0.25, 0.4, 0.55, 0.7];
    for (let it = 0; it < 3; it++) {
      const s = Object.assign({}, sw, { barrels: angs }), R = rig(s), m = muzzlesOf(R, bossCam(R, s));
      angs = xs.map((x01, i) => {
        const tx = x01 * FW, ty = GW(tx), T = 0.95 + i * 0.03;
        const v = [(tx - m[i].x) / T, (ty - m[i].y - 0.5 * g * T * T) / T];
        return Math.atan2(v[1], v[0] * face);
      });
    }
    return angs.map((a) => clamp(a, -Math.PI / 2, Math.PI / 2));
  }
  // The Carpet Bomb's strip as the art lays it for a run shifted by D s along the loop: the bombs
  // leave the bay at rt = 2.95 + 0.25 k + D with the path's speed and fall 0.62 s (P2.setup
  // :3226-3233, the pose at rt drawn at the view's own scale as the art aims its bombs); its middle,
  // a frame fraction. On the near pass (its releases within 0-6 s of the loop) it runs left to right.
  const D_LO = -2.95, D_HI = 6 - 3.7;
  function stripMid(D) {
    let lo = Infinity, hi = -Infinity;
    for (const r of RUN.rt) {
      const rt = r + D, s = Object.assign(baseP2(rt), { t: rt, u: U0, size: 'M', phase: 2 });
      const R = rig(s), bay = bayOf(R, bossCam(R, s)), x1 = bay.x + path(rt).vx * RUN.fall;
      lo = Math.min(lo, x1); hi = Math.max(hi, x1);
    }
    return (lo + hi) / 2 / VW;
  }
  // DERIVED: the run's shift along the loop that puts its strip's middle over the record's
  function runShift(xc) {
    let lo = D_LO, hi = D_HI;
    if (xc <= stripMid(lo)) return lo;
    if (xc >= stripMid(hi)) return hi;
    for (let i = 0; i < 64; i++) { const m = (lo + hi) / 2; if (stripMid(m) < xc) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  // The shift kept with the record it was solved for (C9d fix round 1): each new record rebuilds the
  // plan from the first record, and a solve is 66 strips of four rigs, so without it a long sky raid
  // would solve every run again at each record. runShift is pure in xc, so a kept shift is the one it
  // would solve again; a record whose strip is not the one its shift was solved for is solved again.
  const shifts = new WeakMap();   // attack record -> {xc, D}
  function shiftOf(a, xc) {
    const hit = shifts.get(a);
    if (hit && hit.xc === xc) return hit.D;
    const D = runShift(xc);
    shifts.set(a, { xc, D });
    return D;
  }

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts:
  //   stand {g0, view}                     the entrance (phase 1's stance), the merge (the mega form's)
  //   loop  {g0, view, tau0}               the view's loop from loop time tau0
  //   move  {g0, g1, view, from, to}       a phase change's transition, from the pose it cuts
  //   face  {g0, gi, gEnd, ...}            a Broadside (phase 1, the mega form) or a Railstorm
  //   warp  {g0, gi, gEnd, tau0, taui}     a Carpet Bomb run on the sky raid's loop
  // and the thrown beats as overlays over them (they move nothing along: the sky raid's substitute
  // Broadside, Chain Lightning, the mega form's Carpet Bomb bay), on over a phase change's move.
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const endAt = R.end ? R.end.at : Infinity;
    const ctx = { runs, overlays, startAt };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1' });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', tau0: 0 });
    const ev = recordEvents(R, WEAPONS);
    // busy: until the body is free (a facing beat, a Carpet Bomb run, a phase change's move, the
    // merge); limbs: until a thrown beat may play (a body beat or the merge; never a move, C9-F11)
    let busy = -Infinity, limbs = -Infinity, view = 'p1', mega = false;
    const lastEnd = { broadside: -Infinity, chain: -Infinity, bay: -Infinity };
    const sizeOf = (t) => { const z = latest(R.size, t); return z ? z.size : 'S'; };
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema draws those 6 s, and the
        // mega form then hovers over the stage and loops
        const megaT0 = e.at + MERGE_MS;
        cut(runs, e.at);
        runs.push({ type: 'stand', g0: e.at, view: 'mega', merge: true });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', tau0: 0 });
        busy = limbs = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;
        const g0 = Math.max(e.at, busy), g1 = g0 + TRANSITION_MS;
        const from = poseV(ctx, g0, false), ov0 = ovFrom(runs, g0);   // a thrown beat laid before it plays on over it
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, from, to: BASE[next](0), ov0, startAt });
        runs.push({ type: 'loop', g0: g1, view: next, tau0: 0, ov0 });
        busy = g1; view = next;
        continue;
      }
      const a = e.a, kind = WEAPONS[a.weapon];
      if (!a.markers.length) continue;                       // nothing to aim at or fly over
      const body = (kind === 'broadside' && (view === 'p1' || view === 'mega')) || (kind === 'rail' && view === 'mega') || (kind === 'carpet' && view === 'p2');
      if (body) {
        // a body beat: from when the body is free, landing on impactAt
        const g0 = Math.max(a.t0, busy);
        if (!(a.impactAt > g0)) continue;                   // no time left: it lands without the body
        const run = kind === 'carpet' ? warpRun(ctx, a, g0) : faceRun(ctx, a, kind, view, g0, sizeOf(a.t0));
        if (!run) continue;                                   // too little time left to fly the run
        cut(runs, g0);
        runs.push(run);
        if (run.type === 'face') runs.push({ type: 'loop', g0: run.gEnd, view, tau0: run.A0 + (run.aE - run.a0) });
        busy = limbs = run.gEnd;
        continue;
      }
      // thrown: while no body beat has it (over a phase change's move too, C9-F11), one of a kind at a
      // time (the first wins)
      const o = kind === 'broadside' && view === 'p2' ? { kind: 'broadside', span: vBeat(0).ai - vBeat(0).a0, len: vBeat(0).aE - vBeat(0).a0 }
        : kind === 'chain' && (view === 'p3' || view === 'mega') ? { kind: 'chain', span: CHAIN.span, len: CHAIN.span + CHAIN.after }
          : kind === 'carpet' && view === 'mega' ? { kind: 'bay', span: RUN.ai - RUN.a0, len: RUN.aE - RUN.a0 } : null;
      if (!o || a.t0 < limbs || !(a.impactAt > a.t0) || a.t0 < lastEnd[o.kind]) continue;
      Object.assign(o, { g0: a.t0, gi: a.impactAt, sigma: o.span / ((a.impactAt - a.t0) / 1000) });
      o.gEnd = o.len <= o.span ? o.g0 + (o.len / o.sigma) * 1000 : o.gi + (o.len - o.span) * 1000;
      if (o.kind === 'broadside') o.angs = overAim(ctx, a, o, sizeOf(a.t0));
      overlays.push(o);
      lastEnd[o.kind] = o.gEnd;
    }
    return ctx;
  }
  // A facing beat (DERIVED where the art has none: its views fire each Broadside, and the mega form
  // each Railstorm, at the side it faces): it turns to face its fan (the first fan on the side it faces;
  // else the first fan) or its first circle, from wherever it is (from mid-turn too: the remaining
  // angle at the view's own turn rate, the turn's swing blended in from the one it was in), then plays
  // the art's beat for that side and picks up the view's loop where the art's beat for that side ends.
  // Its drift (phase 1's hover sways along x) is the art's at the beat's art time, offset by where it
  // was at g0 and eased out over the beat. The turn and the beat up to the impact are time-scaled into
  // [g0, impactAt]. The mega form's Broadside is phase 1's over the mega form's own stance, laid on its
  // loop where its Railstorm for that side is.
  function faceRun(ctx, a, kind, view, g0, size) {
    const cur = poseV(ctx, g0, false);
    let side, fan = null;
    if (kind === 'broadside') {
      const fans = fansOf(a.markers), faces = cur.yaw === YL ? -1 : cur.yaw === YR ? 1 : 0;
      fan = fans.find((f) => f.side === faces) || fans[0];
      side = fan.side;
    } else side = x01Of(a.markers[0].x) < 0.5 ? -1 : 1;
    const W = kind === 'broadside' ? vBeat(VOLLEY[side]) : rBeat(RAIL[side]);
    const A0 = view === 'mega' ? RAIL[side].lock : W.a0;
    const Ys = side < 0 ? YL : YR, stance = BASE[view](A0);
    const turnD = cur.yaw === Ys ? 0 : (TURN[view].d * Math.abs(Ys - cur.yaw)) / (YL - YR);
    const a0p = W.a0 - turnD, gi = a.impactAt;
    const sigma = (W.ai - a0p) / ((gi - g0) / 1000);
    const gEnd = W.aE <= W.ai ? g0 + ((W.aE - a0p) / sigma) * 1000 : gi + (W.aE - W.ai) * 1000;
    const terms = { headYaw: cur.headYaw || 0, tailYaw: cur.tailYaw || 0, roll: cur.roll || 0, spread: cur.spread || 0, hop: (cur.alt || 0) - stance.alt };
    const run = { type: 'face', view, kind, side, g0, gi, gEnd, sigma, a0p, A0, turnD, yc: cur.yaw, Ys, stance, terms, angs: null,
      fire: W.fire, a0: W.a0, ai: W.ai, aE: W.aE, off: 0 };
    run.off = cur.x - BASE[view](wrap(A0 + (a0p - W.a0), PERIOD[view])).x;
    if (fan) {
      // aimed at the fire moment's pose (P1.setup aims from L.boss(V.fire)), at the record's size
      const tf = g0 + ((W.fire - a0p) / sigma) * 1000;
      // (the phase moves nothing here: the views give alt)
      run.angs = aimFan(worldS(normal(faceArt(run, W.fire, tf), (tf - ctx.startAt) / 1000, view === 'mega' ? 2 : 1, size, view === 'mega'), size), fan.xs, side);
    }
    return run;
  }
  // the art time of a facing beat at t: time-scaled into [g0, gi], then at the art's own speed
  const faceA = (run, t) => (t <= run.gi ? run.a0p + (run.sigma * (t - run.g0)) / 1000 : run.ai + (t - run.gi) / 1000);
  function faceArt(run, a, t) {
    const view = run.view, A = run.A0 + (a - run.a0);
    const b = BASE[view](wrap(A, PERIOD[view]));
    const q = c01((t - run.g0) / (run.gEnd - run.g0));
    const x = b.x + run.off * (1 - sm(q));
    const P = Object.assign({}, run.stance, { x, groundY: run.off ? G[view](x) : b.groundY });
    if (a < run.a0) {
      // the turn: P1's own tr (:3147-3150) or the mega's (:3720), its swing blended from the one at g0
      const qT = c01((a - run.a0p) / run.turnD), e = Math.sin(Math.PI * qT), d = Math.sign(run.Ys - run.yc), w = sm(qT);
      const T = TURN[view].terms(e, d);
      P.yaw = lerp(run.yc, run.Ys, w); P.act = 'move';
      for (const f of Object.keys(T)) if (f !== 'hop') P[f] = run.terms[f] * (1 - w) + T[f] * w;
      if (T.hop !== undefined) P.alt = run.stance.alt + run.terms.hop * (1 - w) + T.hop * w;
      return P;
    }
    if (run.kind === 'broadside') {
      // P1.boss (:3156-3164) for this volley
      const fire = run.fire, c0 = fire - 1.5;
      if (a >= c0 && a < fire + 0.6) { P.act = 'attack'; P.charge = a < fire ? sm((a - c0) / 1.5) : 1 - (a - fire) / 0.6; if (run.angs) P.barrels = run.angs.slice(); }
      const r = a - fire;
      if (r > -0.01 && r < 0.8) P.recoil = [0, 1, 2, 3, 4].map((i) => { const k = r - i * 0.07; return k < 0 ? 0 : Math.max(0, 1 - k / 0.35); });
    } else {
      // PG.mega (:3722-3726) for this Railstorm
      const V = RAIL[run.side];
      if (a > V.lock && a < V.fire + 0.9) {
        const k = sm((a - V.lock) / 0.5) * (1 - sm((a - V.fire - 0.5) / 0.4));
        P.podAim = lerp(0.3, 0.72, k); P.charge = a < V.fire ? sm((a - V.lock) / 1.5) : 1 - sm((a - V.fire) / 0.8); P.act = 'attack';
      }
    }
    return P;
  }
  // A Carpet Bomb run (DERIVED where the art shows one run a loop, on its near pass at 2.07-4.1):
  // the art's run shifted along the loop so that its strip's middle lies over the record's first
  // strip's (runShift), the loop's clock time-scaled from where it is at g0 to the run's impact on
  // impactAt (the record wins, C9-F2: from standing still to 8 times the art's speed, a whole loop in
  // the record's 1.5 s of warning), then on at the art's speed; the bay opens and shuts at the run's
  // own art time, time-scaled the same way. A run that would need the loop played faster than a whole
  // loop in the record's own warning (its start held back by a phase change's move that waited for a
  // beat: the server attacks again as soon as its own transition ends) is not flown: the bombs land
  // without the body, as a body beat with no time left does (null).
  function warpRun(ctx, a, g0) {
    const run = runAt(ctx.runs, g0), tau0 = clockOf(run, g0);
    const m = a.markers[0], D = shiftOf(a, x01Of(m.k === 'strip' ? (m.x0 + m.x1) / 2 : m.x));
    const taui = tau0 + wrap(RUN.ai + D - tau0, 12), gi = a.impactAt;
    const sigma = (taui - tau0) / ((gi - g0) / 1000);
    if (sigma > 12 / ((a.impactAt - a.t0) / 1000)) return null;
    return { type: 'warp', view: 'p2', g0, gi, gEnd: gi + (RUN.aE - RUN.ai) * 1000, tau0, taui, sigma };
  }
  // the loop's clock (loop time, not wrapped) of a sky-raid run at t
  function clockOf(run, t) {
    if (run.type === 'warp') return t <= run.gi ? run.tau0 + (run.sigma * (t - run.g0)) / 1000 : run.taui + (t - run.gi) / 1000;
    return run.tau0 + (t - run.g0) / 1000;
  }
  function warpPose(run, t) {
    const P = baseP2(wrap(clockOf(run, t), 12));
    if (t <= run.gi) P.vx *= run.sigma;                       // the path's speed at the loop's own rate
    const b = t <= run.gi ? RUN.a0 + ((RUN.ai - RUN.a0) * (t - run.g0)) / (run.gi - run.g0) : RUN.ai + (t - run.gi) / 1000;
    P.bay = bayAt(b);
    return P;
  }
  // The sky raid's substitute Broadside (DERIVED; spec 3.0, a far lane's): phase 1's charge, aim and
  // recoil over the flight, the act the flight's; aimed at the first fan on the side it faces (else
  // the first) from the fire moment's pose as the plan has it when the record is read, at the record's
  // size; facing its frame's forward on screen
  function overAim(ctx, a, o, size) {
    const tf = o.g0 + (1.5 / o.sigma) * 1000, P = poseV(ctx, tf, false);
    P.charge = 1; P.recoil = [1, 0, 0, 0, 0];
    const face = Math.cos(P.yaw) >= 0 ? 1 : -1, fans = fansOf(a.markers), fan = fans.find((f) => f.side === face) || fans[0];
    return aimFan(worldS(normal(P, (tf - ctx.startAt) / 1000, 2, size, false), size), fan.xs, face);
  }
  // the overlay's own art time at t: time-scaled into [g0, gi], then at the art's own speed
  const elOf = (o, t) => (t <= o.gi ? (o.sigma * (t - o.g0)) / 1000 : o.span + (t - o.gi) / 1000);
  function overlaid(ctx, run, t, P) {
    for (const kind of ['broadside', 'chain', 'bay']) {
      const o = lastOverlay(ctx.overlays, run, t, kind);
      if (!o) continue;
      const el = elOf(o, t);
      if (!(el >= 0 && el < o.len)) continue;
      if (kind === 'broadside') {
        // P1.boss (:3156-3164) with its fire 1.5 s in, the act left the flight's
        const fire = 1.5;
        if (el < fire + 0.6) { P.charge = el < fire ? sm(el / 1.5) : 1 - (el - fire) / 0.6; P.barrels = o.angs.slice(); }
        const r = el - fire;
        if (r > -0.01 && r < 0.8) P.recoil = [0, 1, 2, 3, 4].map((i) => { const k = r - i * 0.07; return k < 0 ? 0 : Math.max(0, 1 - k / 0.35); });
      } else if (kind === 'chain') {
        // P3.boss (:3435-3437): the head thrown up, the horns charging to the strike
        P.act = 'special'; P.charge = el < CHAIN.span ? sm(el / CHAIN.span) : 1;
      } else P.bay = bayAt(RUN.a0 + el);                     // the mega form's bay over its stance (DERIVED)
    }
    return P;
  }

  // ---- evaluation ---------------------------------------------------------------------------------
  // A phase change (spec 3.0: 2 s, the boss's own transition move; DERIVED, the art has none): an
  // eased blend of the pose it cuts and the next view's loop start (the sky raid's at the loop's left
  // end, where it starts going right; the Storm Crown's hovering over the citadel, about to land), the
  // yaw the shorter way round, the next view's act from the start (it takes off into the sky raid,
  // or comes down to land), the roar's jaw closing to that act's own. Flight beats the wings slower
  // than a hover (the rig's freq, :923), and the art never changes between the two, so the move
  // carries the wing beat's phase (s.wing) from the one clock to the other: no beat jumps (at normal
  // motion; under Reduced motion the rig beats them slower still, so it is caught up at the move's
  // ends as the art's own act changes are).
  const NUMS = { x: 0, headYaw: 0, tailYaw: 0, roll: 0, spread: 0, alt: 0, charge: 0, scale: 1, dim: 0, bay: 0, vx: 0, pitch: 0 };
  const JAW0 = { special: 0.62, attack: 0.46, fly: 0.12, move: 0.16 };   // the rig's own (:1015)
  const FREQ = (act) => (act === 'fly' ? 1.05 : 1.35);                    // the rig's own (:923)
  function movePose(run, t) {
    const k = c01((t - run.g0) / (run.g1 - run.g0)), e = sm(k), A = run.from, Z = run.to;
    const P = { act: Z.act };
    for (const [f, d] of Object.entries(NUMS)) if (A[f] !== undefined || Z[f] !== undefined) P[f] = lerp(A[f] !== undefined ? A[f] : d, Z[f] !== undefined ? Z[f] : d, e);
    P.yaw = A.yaw + wrapA(Z.yaw - A.yaw) * e;
    P.groundY = G[run.view](P.x);
    if (A.jaw != null && k < 1) P.jaw = lerp(A.jaw, JAW0[Z.act] || 0.06, e);
    const fA = FREQ(A.act), fZ = FREQ(Z.act);
    if (fA !== fZ && k < 1) {
      // the phase from the cut pose's clock to the next one's, the whole beats between them at the
      // move's end left out (the beat runs at most about 0.8 a second off its own pace meanwhile)
      const ts = (t - run.startAt) / 1000, t1 = (run.g1 - run.startAt) / 1000, n = Math.round(t1 * (fZ - fA));
      P.wing = wrap(ts * fA + e * (ts * (fZ - fA) - n), 1);
    }
    return P;
  }
  // the pose at t in the view's terms (px, hover units), the thrown beats over it or not
  function poseV(ctx, t, ov = true) {
    const run = runAt(ctx.runs, t);
    let P;
    if (run.type === 'stand') P = BASE[run.view](0);
    else if (run.type === 'loop') P = BASE[run.view](wrap(run.tau0 + (t - run.g0) / 1000, PERIOD[run.view]));
    else if (run.type === 'warp') P = warpPose(run, t);
    else if (run.type === 'face') P = faceArt(run, faceA(run, t), t);
    else P = movePose(run, t);
    return ov ? overlaid(ctx, run, t, P) : P;
  }
  // The module-shaped pose: what the views hand draw / drawMega as s, its x and groundY as frame
  // fractions (x01, groundY01), vx in tank heights a second, t the fight's clock (the art's loop time
  // restarts its wing beat and bobs at every loop's wrap; the fight's never does), phase the fight's,
  // size the fight's (none in the mega form, which drawMega draws at twice size S). The drawing side
  // adds x = x01 w, groundY = groundY01 h, vx x u, u, hp (the fight's health) and reduced.
  const FIELDS = ['yaw', 'headYaw', 'tailYaw', 'roll', 'spread', 'act', 'alt', 'charge', 'barrels', 'recoil', 'scale', 'dim', 'bay', 'vx', 'jaw', 'pitch', 'podAim', 'wing'];
  function normal(P, tSec, phase, size, mega) {
    const out = { t: tSec, x01: P.x / VW, groundY01: P.groundY / VH };
    for (const f of FIELDS) if (P[f] !== undefined && P[f] !== null) out[f] = Array.isArray(P[f]) ? P[f].slice() : P[f];
    if (out.vx !== undefined) out.vx = P.vx / U0;
    out.phase = phase;
    if (!mega) out.size = size;
    out.mega = mega;
    return out;
  }
  function art(ctx, t, phase, size, mega) {
    return normal(poseV(ctx, t), (t - ctx.startAt) / 1000, phase, size, mega);
  }
  // the pose as the module draws it at the world frame (12,000 x 5,520 px, one tank height U), the
  // mega form through megaS
  function worldS(a, size) {
    const s = { t: a.t, x: a.x01 * FW, groundY: a.groundY01 * FH, u: U, hp: 1, reduced: false };
    for (const f of FIELDS) if (a[f] !== undefined) s[f] = Array.isArray(a[f]) ? a[f].slice() : a[f];
    if (a.vx !== undefined) s.vx = a.vx * U;
    s.phase = a.phase;
    if (a.mega) return megaS(s);
    s.size = size || a.size;
    return s;
  }
  const placed = perArt((a) => {
    const s = worldS(a), R = rig(s), C = bossCam(R, s);
    const zf = C.dir(dr3(R.Mb3, [0, 0, 1]))[2];
    return { s, R, C, zf, sgn: zf >= 0 ? 1 : -1 };
  });
  function derive(a, stage) {
    const { s, R, C, sgn } = placed(a), depth = s.scale || 1;
    const frame = (j, b) => { const p = C.P(j), q = C.P(b); return { x01: p.x / FW, y01: p.y / FH, rot: Math.atan2(q.y - p.y, q.x - p.x), scale: p.s * depth }; };
    const body = frame([0, R.hipY, 0], ap3(R.Mb3, [0, -1, 0]));
    const wing = (g) => { const P = wingPlane(g > 0 ? R.wingN : R.wingF, g); return frame(P.S3, P.Wr3); };
    // the bones (the header): each part's frames, built when first asked for, m = K (C.R Fb)
    const K = R.K, mega = !!a.mega;
    let F = null;
    const bones = (part) => {
      if (!Object.prototype.hasOwnProperty.call(BONES.stormwing, part)) throw new RangeError(`boss-script: stormwing has no part ${String(part)}`);
      if (!F) F = swFrames(R, mega, stage, K / depth);
      const out = {};
      for (const id of Object.keys(BONES.stormwing[part])) {
        const Fb = F[id];
        if (!Fb) { out[id] = null; continue; }
        const m = mm(C.R, Fb);
        for (let i = 0; i < 12; i++) m[i] *= K;
        out[id] = { m, w: null };
      }
      return out;
    };
    return {
      x01: body.x01, y01: body.y01, r01: (BOSS_S * (a.mega ? 2 : SIZE[a.size]) * U) / 2 / FH, facing: sgn, plane: 'play', hidden: false,
      parts: { body, wingL: wing(1), wingR: wing(-1) },
      key: (a.mega ? 'mega-' : '') + (a.act || 'idle') + (sgn < 0 ? '-l' : '-r'),
      bones, cam: { ox: s.x, oy: s.groundY, D: C.D, mn: 0.12, kz: 1 / K }, clip: null,
    };
  }
  // The weak spot: the chest turbine on the flank toward the viewer (bossInfo :1454-1462), its circle
  // 12.5 frame units across the frame's scale, narrowed as the flank turns away. Double damage always
  // and nothing in the art opens it more (spec 3.4; R16: exposure is in r01), so never exposed.
  function weak(a) {
    const { R, C, zf, sgn } = placed(a);
    const w = C.P(ap3(R.Mb3, [15, 1, sgn * 14.2]));
    return { x01: w.x / FW, y01: w.y / FH, r01: (12.5 * R.K * w.s * Math.sqrt(Math.max(0.3, Math.abs(zf)))) / FH, exposed: false };
  }
  return { plan, art, derive, weak };
})();

// ======================================================================================
// THE ECLIPSE WARDEN (C9e): moved from boss-warden.js (P2 checkpoint, sha1
// 18e06acb36bada952a061b8102aa38962a375834; line numbers are that file's). Its
// views pose it with the s a bare draw / drawMega takes (sceneS :2512-2516,
// titanS :3396-3399): its ground point in the pixels of the temple camera,
// which cranes up (the arena drawn at 874 x hV, hV >= 402, its top on the
// frame's top: craneFrame), pose weights (makeQ) and its altitude in pixels; so
// does this, with the views' own geometry, and then hands the pose over in frame
// fractions (ruling C9-F1): x01 = x / w and groundY01 = groundY / hV exactly (a
// fraction of the craned arena: the crane is the fight camera's), alt in tank
// heights of the view. The rig, makeQ, titanQ, the views' choreography (their
// bossAt / titanAt), the ground, the crane and the Corona Flares' flight are
// moved as they are; this file adds only how the records lay them out. The legs,
// the halo, the relics, the light and the damage are the drawing's.
// ======================================================================================
IMPL.warden = (() => {
  const ARENA = BOSSES.warden.arena;
  const x01Of = (x) => (x - WB_FX) / FW;

  // ---- the module's maths (:77, 83-84, 99-103), as they are; its c01, clamp, lerp and sm are the boss
  // script's c01, clamp, lerp and ease, the same functions ----
  const TAU = Math.PI * 2;
  const sm = ease;
  const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
  const BOSS_S = 4.0, MEGA_X = 8.0, MEGA_CAM = 0.8125, MINION_X = 1.3;
  const battleU = (w, h) => clamp(Math.min(h * 0.08, w * 0.0368), 6, 400);
  const ramp = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : c01((t - a) / (b - a)));
  const bump = (t, a, b, c, d) => sm(ramp(t, a, b)) * (1 - sm(ramp(t, c, d)));
  const wrapT = (d, T) => ((d % T) + T) % T;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

  // ---- the 3D engine (:277-300, 405): what places the rig ----
  const F3 = 440, PITCH = 0.16;
  const mI = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function mY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function mZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
  const mSc = (x, y, z) => [x, 0, 0, 0, y, 0, 0, 0, z];
  function mM(A, B) {
    return [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  }
  const mv = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  // a transform = { m: 3x3, p: [x, y, z] }: local -> parent
  const tf = (x, y, z, m) => ({ m: m || mI(), p: [x, y, z] });
  function tM(A, B) { const q = mv(A.m, B.p[0], B.p[1], B.p[2]); return { m: mM(A.m, B.m), p: [q[0] + A.p[0], q[1] + A.p[1], q[2] + A.p[2]] }; }
  function tP(A, x, y, z) { const q = mv(A.m, x, y, z); return [q[0] + A.p[0], q[1] + A.p[1], q[2] + A.p[2]]; }
  const tMov = (A, x, y, z) => tM(A, tf(x, y, z));
  // rotate about a pivot (px, py, pz) in A's local frame
  const tPiv = (A, px, py, pz, m) => tM(tM(tMov(A, px, py, pz), { m, p: [0, 0, 0] }), tf(-px, -py, -pz));
  const CAM0 = mX(-PITCH);
  // (C10e) what the bone frames add (boss-warden.js as handed off: :289 n3, :308 tRot, :312 cross, :314-320 mAlign,
  // :106 eo, :1653 handT), as they are
  const n3 = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const tRot = (A, m) => tM(A, { m, p: [0, 0, 0] });
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // rotation taking local +y onto d, local +z as near the hint as possible
  function mAlign(d, hint) {
    const Y = n3(d[0], d[1], d[2]);
    let h = hint || [0, 0, 1], dt = h[0] * Y[0] + h[1] * Y[1] + h[2] * Y[2];
    if (Math.abs(dt) > 0.97) { h = Math.abs(Y[1]) < 0.9 ? [0, -1, 0] : [1, 0, 0]; dt = h[0] * Y[0] + h[1] * Y[1] + h[2] * Y[2]; }
    const Z = n3(h[0] - dt * Y[0], h[1] - dt * Y[1], h[2] - dt * Y[2]), X = cross(Y, Z);
    return [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  }
  const eo = (k) => { k = c01(k); return 1 - (1 - k) * (1 - k) * (1 - k); };
  function handT(arm, hint) { const d = [arm.h[0] - arm.e[0], arm.h[1] - arm.e[1], arm.h[2] - arm.e[2]]; return tM(tf(arm.h[0], arm.h[1], arm.h[2], mAlign(d, hint)), tf(0, 11, 0)); }

  // ---- the rig (:550-595 the arm keyframes, :597-711 actPose and makeQ, :770-815 wardenRig) ----
  const YAW = 0.76;                     // facing a side = a 3/4 view, ~44 degrees round
  // Arm keyframes for a Warden FACING RIGHT (its near, leading side is body -x). [elbow, hand]
  // in the torso frame. Facing left uses the mirror (blended through the turn, never snapped).
  const SHOULDER3 = { UL: [-29, -66, 0], UR: [29, -66, 0], LL: [-24, -53, -5], LR: [24, -53, -5], ML: [-31, -58, -1], MR: [31, -58, -1] };
  const KF3 = {
    idle:   { UL: [[-46, -82, -1], [-34, -99, -11]], LL: [[-35, -43, 3], [-33, -29, 7]] },
    hover:  { UL: [[-44, -77, 4], [-52, -90, 9]], LL: [[-38, -45, 5], [-42, -33, 9]] },
    charge: { UL: [[-31, -90, 8], [-11, -110, 10]], LL: [[-35, -44, 6], [-30, -32, 10]] },
    // the throw: the arm on the facing side swings round in front of the body and out toward the target
    throw:  { UR: [[40, -78, 22], [31, -84, 50]], UL: [[-39, -85, -4], [-35, -101, -10]], LL: [[-39, -46, 8], [-44, -36, 12]], LR: [[36, -44, 0], [38, -31, 2]] },
    spread: { UL: [[-47, -77, 3], [-63, -87, 5]], LL: [[-41, -52, 5], [-57, -50, 7]] },
    raise:  { UL: [[-37, -90, 3], [-41, -115, 5]], LL: [[-39, -58, 7], [-50, -70, 9]] },
    stomp:  { UL: [[-45, -83, 0], [-51, -99, 0]], LL: [[-39, -51, 5], [-48, -59, 7]] },
    call:   { UL: [[-41, -94, 7], [-47, -116, 15]], LL: [[-47, -57, 12], [-62, -64, 22]] },
    catch:  { LL: [[-42, -50, 14], [-40, -44, 30]] },
    brace:  { UL: [[-47, -81, 9], [-52, -97, 15]], LL: [[-45, -49, 11], [-52, -40, 17]] },
    // the Titan (and the fusion): six arms, the middle pair on the new sockets
    tidle:  { UL: [[-49, -91, -2], [-36, -111, -10]], ML: [[-53, -62, 6], [-67, -71, 14]], LL: [[-41, -46, 6], [-36, -32, 12]] },
    treach: { UL: [[-45, -96, 6], [-55, -118, 14]], ML: [[-57, -66, 12], [-78, -72, 22]], LL: [[-50, -52, 12], [-66, -50, 22]] },
    tcharge:{ UL: [[-34, -104, 6], [-12, -128, 8]], ML: [[-57, -71, 8], [-73, -86, 12]], LL: [[-41, -46, 8], [-35, -32, 14]] },
    tlaunch:{ UR: [[46, -90, 22], [34, -96, 54]], UL: [[-41, -101, -4], [-33, -120, -10]], MR: [[52, -66, 12], [62, -76, 26]], ML: [[-53, -62, 6], [-67, -71, 14]] },
  };
  // fill in the mirror arm of symmetric keys
  for (const k in KF3) {
    const F = KF3[k];
    for (const [a, b] of [['UL', 'UR'], ['LL', 'LR'], ['ML', 'MR']]) {
      if (F[a] && !F[b]) F[b] = F[a].map((p) => [-p[0], p[1], p[2]]);
    }
  }
  const ARMS4 = ['UL', 'UR', 'LL', 'LR'], ARMS6 = ['UL', 'UR', 'ML', 'MR', 'LL', 'LR'];
  const MIRROR = { UL: 'UR', UR: 'UL', LL: 'LR', LR: 'LL', ML: 'MR', MR: 'ML' };
  function armSet(keys) { const o = {}; for (const k of keys) o[k] = { e: [0, 0, 0], h: [0, 0, 0] }; return o; }
  // blend keyframe set F (facing right) into A by weight w; mw = 0 facing right .. 1 facing left
  function blendKF(A, F, w, mw) {
    if (!(w > 0.001) || !F) return;
    for (const k in A) {
      const src = F[k], srcM = F[MIRROR[k]];
      if (!src && !srcM) continue;
      for (let j = 0; j < 2; j++) {
        const a = src ? src[j] : srcM[j].map((v, i) => (i ? v : -v));
        const b = srcM ? [-srcM[j][0], srcM[j][1], srcM[j][2]] : a;
        const p = j ? A[k].h : A[k].e;
        for (let i = 0; i < 3; i++) p[i] = lerp(p[i], lerp(a[i], b[i], mw), w);
      }
    }
  }

  // Default pose weights for a bare draw(ctx, s) call, from s.act and s.t.
  function actPose(s) {
    const t = num(s.t, 0), act = s.act || 'idle', ph = s.phase === 2 || s.phase === 3 ? s.phase : 1;
    if (act === 'move') return { walk: 1, phi: t * TAU * 1.1 };
    if (act === 'fly') return { hover: 1 };
    if (act === 'attack') {
      const c = wrapT(t, 2.6);
      return { charge: bump(c, 0, 0.3, 1.3, 1.42), orb: c < 1.4 ? ramp(c, 0.05, 1.3) : 0, throw: bump(c, 1.32, 1.42, 1.75, 2.3), hover: ph >= 2 ? 1 : 0 };
    }
    if (act === 'special') {
      if (ph === 3) return { raise: 1, blaze: 1, hover: 1 };
      const c = wrapT(t, 3.2);
      return { spread: bump(c, 0, 0.6, 2.2, 3.0), blaze: bump(c, 0.2, 1.4, 1.7, 2.6), hover: ph === 2 ? 1 : 0 };
    }
    return { hover: 0 };
  }
  const stageOf = (hp) => (hp > 0.66 ? 1 : hp > 0.33 ? 2 : hp >= 0.1 ? 3 : 4);

  // Everything the figure needs, from s (+ s.pose).
  function makeQ(s, H) {
    const t = num(s.t, 0), reduced = !!s.reduced, mo = reduced ? 0.45 : 1;
    const phase = s.phase === 2 || s.phase === 3 ? s.phase : 1;
    const w = Object.assign({}, s.pose || actPose(s));
    const f = clamp(num(s.face, 1), -1, 1);
    const hf = s.headFace != null ? clamp(num(s.headFace, f), -1, 1) : f;
    const yaw = s.yaw != null ? num(s.yaw, 0) : f * YAW;
    const hp = c01(num(s.hp, 1)), stage = stageOf(hp);
    const titan = !!s.titan;
    const hover = c01(num(w.hover, 0));
    const walk = c01(num(w.walk, 0)), phi = num(w.phi, 0);
    const st = c01(num(w.stomp, 0)), slam = c01(num(w.slam, 0));
    const mw = sm((0.3 - f) / 0.6);                       // 0 facing right .. 1 facing left (smooth through the turn)
    const flick = stage === 4 && !reduced ? 0.55 + 0.45 * Math.sin(t * 4.1) * Math.sin(t * 2.3 + 1) : 1;
    const q = {
      t, mo, reduced, phase, H, hp, stage, titan, mw, flick,
      yaw, yawL: s.hipFace != null ? clamp(num(s.hipFace, f), -1, 1) * YAW : yaw,
      eclipse: num(s.eclipse, phase === 3 ? 1 : phase === 2 ? 0.74 : 0.42),
      blaze: c01(num(w.blaze, 0) + (phase === 3 ? 0.35 : 0)),
      spin: t * 0.18 * mo + num(w.spinAdd, 0),
      hover, walk, phi,
      hit: reduced ? 0 : c01(num(s.hit, 0)),
      orb: c01(num(w.orb, 0)),
      expose: phase === 3 ? 1 : 0,
      breathe: Math.sin(t * 1.7) * 0.8 * mo,
      dim: stage === 3 ? 0.5 : stage === 4 ? 1 : 0,
      haloScale: num(w.haloScale, 1),
      panel: c01(num(w.panel, 0)),                       // the chest side panels slide open (fusion)
      surge: c01(num(w.surge, 0)),                       // the power surge (fusion): every inlay blazes
    };
    // turn: the head leads; the torso twists between head and hips; the feet step round
    q.headTw = (hf - f) * YAW * 0.9;
    q.twist = num(w.twist, 0) + q.headTw * 0.25 + (mw > 0.5 ? 1 : -1) * c01(num(w.throw, 0)) * -0.22;
    q.headTw -= q.twist;
    q.nod = num(w.nod, 0) + 0.08 * c01(num(w.raise, 0) + num(w.call, 0)) - 0.05 * st;
    q.bend = num(w.bend, 0) + 0.06 * st - 0.05 * c01(num(w.call, 0)) + 0.04 * c01(num(w.brace, 0));
    // body offsets: the waddle sways the body over the planted leg; a slam squashes it.
    q.bx = Math.sin(phi) * 1.6 * walk + num(w.bx, 0);
    q.by = -Math.abs(Math.sin(phi)) * 1.3 * walk + 2.6 * slam - 1.2 * st + 2.4 * c01(num(w.brace, 0)) + num(w.by, 0);
    // legs: ankles in the root frame
    const step = num(w.walkDir, f >= 0 ? 1 : -1), sx = Math.cos(yaw) * step, sz = Math.sin(yaw) * step;
    const A = 6 * walk, sL = Math.sin(phi), cL = Math.cos(phi);
    let liftL = Math.max(0, cL) * 7 * walk, liftR = Math.max(0, -cL) * 7 * walk;
    const ts = s.turnStep != null ? c01(num(s.turnStep, 0)) : -1;
    if (ts >= 0) { liftL = Math.max(liftL, 6.5 * bump(ts, 0.06, 0.22, 0.32, 0.48)); liftR = Math.max(liftR, 6.5 * bump(ts, 0.5, 0.66, 0.76, 0.94)); }
    liftL = Math.max(liftL, st * 17 * (1 - mw)); liftR = Math.max(liftR, st * 17 * mw);
    const dang = Math.sin(t * 1.3 * mo) * 1.3;
    q.ankL = [lerp(-15 + sx * A * sL, -11.5 + dang, hover), lerp(-9 - liftL, -7, hover), lerp(sz * A * sL, -2, hover)];
    q.ankR = [lerp(15 - sx * A * sL, 11.5 - dang, hover), lerp(-9 - liftR, -7, hover), lerp(-sz * A * sL, -2, hover)];
    if (ts >= 0) { const tw = Math.sin(ts * Math.PI) * 0.18; q.footTwL = tw; q.footTwR = -tw; } else { q.footTwL = 0; q.footTwR = 0; }
    q.toe = -0.42 * hover;
    // arms
    const keys = titan || s.sixArms ? ARMS6 : ARMS4;
    const tw = titan ? 1 : c01(num(w.titanW, 0)), ww = 1 - tw;
    const AR = armSet(keys);
    blendKF(AR, KF3.tidle, 1, mw);                                       // the six-arm base (the middle pair lives here)
    blendKF(AR, KF3.idle, ww, mw);
    if (ww > 0.001) {
      blendKF(AR, KF3.hover, hover * 0.85 * ww, mw);
      blendKF(AR, KF3.stomp, st * ww, mw);
      blendKF(AR, KF3.spread, c01(num(w.spread, 0)) * ww, mw);
      blendKF(AR, KF3.raise, c01(num(w.raise, 0)) * ww, mw);
      blendKF(AR, KF3.charge, c01(num(w.charge, 0)) * ww, mw);
      blendKF(AR, KF3.throw, c01(num(w.throw, 0)) * ww, mw);
      blendKF(AR, KF3.call, c01(num(w.call, 0)) * ww, mw);
      blendKF(AR, KF3.brace, c01(num(w.brace, 0)) * ww, mw);
      blendKF(AR, KF3.catch, c01(num(w.catch, 0)) * ww, mw);
    }
    if (tw > 0.001) {
      blendKF(AR, KF3.treach, c01(num(w.reach, 0)) * tw, mw);
      blendKF(AR, KF3.tcharge, c01(num(w.charge, 0)) * tw, mw);
      blendKF(AR, KF3.tlaunch, c01(num(w.launch, 0)) * tw, mw);
      blendKF(AR, KF3.brace, c01(num(w.brace, 0)) * 0.6 * tw, mw);
    }
    let i = 0;
    for (const k of keys) {
      const lower = k[0] === 'L', sideL = k[1] === 'L';
      const sw = Math.sin(t * 1.25 * mo + i * 1.7) * 1.1 * mo;
      const swing = lower ? Math.sin(phi + (sideL ? 0 : Math.PI)) * 7 * walk : 0;
      AR[k].h[1] += sw; AR[k].h[0] += sw * 0.6 * (sideL ? -1 : 1); AR[k].e[1] += sw * 0.4;
      AR[k].h[2] += swing; AR[k].e[2] += swing * 0.5;
      i++;
    }
    q.armKeys = keys; q.arms = AR;
    // fists grip the halo in idle and while walking; palms open to levitate, cast and summon
    q.open = c01(hover * 1.2 + num(w.spread, 0) * 1.5 + num(w.raise, 0) * 1.5 + num(w.charge, 0) * 1.5 + num(w.call, 0) * 1.5 + num(w.reach, 0) * 1.5 + (titan ? 0.6 : 0)) * c01(1 - num(w.throw, 0) * 1.4 - num(w.launch, 0) * 1.4);
    q.tabard = Math.sin(phi) * 0.14 * walk + 0.32 * hover + Math.sin(t * 2.1 * mo) * 0.05 * (0.4 + hover);
    q.tabardRoll = -(f >= 0 ? 1 : -1) * 0.16 * hover;
    q.lean = num(s.lean, 0); q.tilt = num(s.tilt, 0);
    q.alt = s.alt != null ? num(s.alt, 0) : hover * (0.45 * H + Math.sin(t * 1.6 * mo) * 0.03 * H);
    q.eyeK = (0.8 + 0.2 * Math.sin(t * 2.3 * mo) + 0.5 * q.blaze + 0.6 * q.surge) * (stage === 4 ? flick : 1);
    q.glyphK = (0.65 + 0.25 * Math.sin(t * 1.9 * mo) + 0.6 * q.blaze + (phase === 3 ? 0.3 : 0)) * (stage === 3 ? 0.62 : stage === 4 ? 0.4 * flick : 1) + 1.2 * q.surge;
    q.scale3 = num(w.scale3, 1);
    q.suit = s.suit || null;                              // relic parts worn (Titan / fusion)
    return q;
  }

  function legIK(hip, ank, out, fwd) {
    const mx = (hip[0] + ank[0]) / 2, my = (hip[1] + ank[1]) / 2, mz = (hip[2] + ank[2]) / 2;
    const d = Math.hypot(ank[0] - hip[0], ank[1] - hip[1], ank[2] - hip[2]), Lb = 16.6;
    const bend = Math.sqrt(Math.max(0, Lb * Lb - (d / 2) * (d / 2)));
    return [mx + fwd[0] * bend + out * 1.6, my + fwd[1] * bend - bend * 0.25, mz + fwd[2] * bend];
  }
  function wardenRig(q) {
    const s3 = q.scale3 || 1;
    let root = tf(q.ox3 || 0, -(q.altU || 0), q.oz3 || 0, mM(mY(q.yawL), mSc(s3, s3, s3)));
    if (q.lean || q.tilt) root = tPiv(root, 0, -50, 0, mM(mZ(q.lean || 0), mX(q.tilt || 0)));
    const hips = tMov(root, q.bx, q.by, 0);
    const torso = tPiv(hips, 0, -43.6, 0, mM(mY(q.twist + (q.yaw - q.yawL)), mX(q.bend)));
    const head = tPiv(torso, 0, -73, 0, mM(mY(q.headTw), mX(q.nod)));
    const hs = q.haloScale || 1;
    let haloM = tMov(head, 0, -88 + q.breathe * 0.5, -14);
    if (q.stage === 4 && !q.titan && !(q.suit && q.suit.arc0)) {
      // CRITICAL: the halo has cracked loose from its mount; it hangs askew (rolled and tipped back,
      // a few units low and to one side) and shudders now and then. A 3D tilt, so it follows the head.
      const jolt = q.reduced ? 0 : 0.035 * Math.sin(q.t * 9.0) * bump(wrapT(q.t, 2.7), 0, 0.05, 0.25, 0.6);
      haloM = tM(haloM, { m: mM(mZ(0.26 + jolt), mX(0.22)), p: [4.5, 5.5, -1.5] });
    }
    const halo = tM(haloM, { m: mSc(hs, hs, hs), p: [0, 0, 0] });
    const fwdT = mv(torso.m, 0, 0, 1), fwdR = mv(root.m, 0, 0, 1);
    const arms = {};
    for (const k of q.armKeys) {
      const a = q.arms[k], sh = SHOULDER3[k];
      arms[k] = { s: tP(torso, sh[0], sh[1], sh[2]), e: tP(torso, a.e[0], a.e[1], a.e[2]), h: tP(torso, a.h[0], a.h[1], a.h[2]) };
    }
    const legs = [];
    for (const sd of [-1, 1]) {
      const an = sd < 0 ? q.ankL : q.ankR;
      const hipW = tP(hips, sd * 12, -40, 0), ankW = tP(root, an[0], an[1], an[2]);
      const kneeW = legIK(hipW, ankW, 0, fwdR);
      const kneeWo = [kneeW[0] + root.m[0] * sd * 1.6 * s3, kneeW[1], kneeW[2] + root.m[6] * sd * 1.6 * s3];
      const foot = tM(tf(ankW[0], ankW[1], ankW[2], root.m), { m: mM(mY(sd < 0 ? q.footTwL : q.footTwR), mX(q.toe)), p: [0, 0, 0] });
      legs.push({ sd, hip: hipW, knee: kneeWo, ank: ankW, foot });
    }
    const b = q.breathe;
    return {
      root, hips, torso, head, halo, arms, legs, fwdT, s3,
      core: tP(torso, 0, -55 + b * 0.5, 16.2),
      coreT: tPiv(tMov(torso, 0, -55 + b * 0.5, 15), 0, 0, 0, mX(-0.25)),
      eyes: [tP(head, -6, -82, 10.2), tP(head, 6, -82, 10.2)],
      haloC: tP(halo, 0, 0, 0),
    };
  }

  // ---- the Titan (:2852-2853, 2855-2870) and the points on a drawn figure (:1330-1343) ----
  const TITAN_CROWN = 118;                                           // feet to the crown's top tier, rig units
  const titanRigH = (u) => (MEGA_X * u * 100) / TITAN_CROWN;         // feet-to-crown = 8.0 tank heights (2x size S)
  const WORN_ALL = { armL: 1, armR: 1, pauldL: 1, pauldR: 1, chest: 1, chakL: 1, chakR: 1, arc0: 1, arc1: 1, arc2: 1, arc3: 1, crown: 1, visor: 1 };
  function titanQ(s, H) {
    const t = num(s.t, 0), mo = s.reduced ? 0.45 : 1;
    let pose = s.pose;
    if (!pose) {
      if (s.act === 'attack') { const c = wrapT(t, 3.4); pose = { charge: bump(c, 0, 0.4, 1.7, 1.9), orb: c < 1.9 ? ramp(c, 0.1, 1.7) : 0, launch: bump(c, 1.8, 1.95, 2.3, 2.9) }; }
      else pose = {};
    }
    pose = Object.assign({ hover: 1, blaze: 0.4 + 0.6 * c01(num(pose.charge, 0)) }, pose);
    const q = makeQ({ t, face: num(s.face, 0.3), headFace: s.headFace, turnStep: s.turnStep, phase: 3, hp: s.hp, reduced: s.reduced, pose, titan: true, eclipse: 1,
      alt: s.alt != null ? s.alt : 0.16 * H + Math.sin(t * 1.2 * mo) * 0.015 * H, hit: s.hit, lean: s.lean }, H);
    q.suit = s.suit || WORN_ALL;
    q.ringSpin = -t * 0.12 * mo; q.ringFire = s.ringFire != null ? s.ringFire : 1; q.tiers = s.tiers != null ? s.tiers : 1;
    q.expose = 0.6; q.black = c01(num(pose.orb, 0));
    return q;
  }

  // a figure-frame point (design units) of a figure drawn at (x, gy) with k px/unit, on screen
  function figPt(x, gy, k, p) { const c = mv(CAM0, p[0], p[1], p[2]), s = F3 / Math.max(F3 * 0.25, F3 - c[2]); return { x: x + c[0] * s * k, y: gy + c[1] * s * k }; }

  // Screen point of a design-space point on a drawn Warden (for hits and launches): (dx, dy) as
  // seen front-on maps onto the front of the part it belongs to, wherever that part has turned.
  function wardenPoint(x, gy, H, q, dx, dy) {
    const k = H / 100;
    q.altU = q.alt / k;
    const rig = q._rig && q._rigK === k ? q._rig : (q._rig = wardenRig(q), q._rigK = k, q._rig);
    const T = dy < -73 ? rig.head : dy > -42 ? rig.hips : rig.torso;
    const z = dy < -73 ? 10 : dy > -42 ? 13 : dy < -64 ? 12 : 15;
    const c = mv(CAM0, ...tP(T, dx, dy, z)), s = F3 / Math.max(F3 * 0.25, F3 - c[2]);
    return { x: x + c[0] * s * k, y: gy + c[1] * s * k };
  }

  // ---- the fight views' frame (:2130-2157 the ground, :2162-2181 the crane, :2503-2508 wardenState,
  // :2580-2584 altFit) ----
  function defaultGround(w, h) { return (x) => h * (0.815 + 0.011 * Math.sin((x / w) * 7.3 + 0.6) + 0.006 * Math.sin((x / w) * 19.1 + 2.0)); }
  // o.ground(x01) -> a fraction of h (the arenas' convention; 1.05..1.5 = a gap, e.g. between
  // rooftops) or px (> 1.5). Sampled once per scene into a table; gaps take the nearest solid
  // ground so nothing ever stands in a hole or falls off the frame.
  function groundFn(w, h, o) {
    const d = defaultGround(w, h);
    if (!o || typeof o.ground !== 'function') return d;
    const f = o.ground, N = Math.max(64, Math.ceil(w / 2)), tab = new Array(N + 1);
    let solid = 0;
    for (let i = 0; i <= N; i++) {
      let v; try { v = +f(i / N); } catch (e) { v = NaN; }
      tab[i] = !isFinite(v) || (v > 1.05 && v <= 1.5) ? NaN : (v <= 1.05 ? v * h : v);
      if (tab[i] === tab[i]) solid++;
    }
    if (!solid) return d;
    const raw = tab.slice();                       // scan the raw samples so every gap fills from its NEAREST edge
    for (let i = 0; i <= N; i++) {
      if (raw[i] === raw[i]) continue;
      let a = i, b = i;
      while (a >= 0 && raw[a] !== raw[a]) a--;
      while (b <= N && raw[b] !== raw[b]) b++;
      tab[i] = a < 0 ? raw[b] : b > N ? raw[a] : (i - a <= b - i ? raw[a] : raw[b]);
    }
    return (x) => {
      const f2 = clamp(x / w, 0, 1) * N, i = Math.min(N - 1, Math.floor(f2)), k = f2 - i;
      return tab[i] + (tab[i + 1] - tab[i]) * k;
    };
  }
  // THE TEMPLE CAMERA (REVISION 2). The bigger Warden flies, and the Titan towers, higher above the
  // temple dais than the arena's own framing has room for. So every fight view of the Warden (p1, p2,
  // p3, mega and the fusion: one camera for all) cranes up a little: the arena is framed TALLER, drawn
  // at w x hV (hV >= h) with its top on the frame's top, so the dais and the tank line sit lower and
  // only the deep temple foundations under the tank line leave the bottom of the frame. It cranes as
  // far as it can (at most 1.2x) while the lowest tank still stands clear above the fusion's bottom
  // letterbox bar (0.89 h). The arenas draw in fractions of their frame, so this is a camera move,
  // not a change to the arena. Returns { hV, G } (G: the surface in px of this frame).
  const TANK_XS = [0.065, 0.145, 0.225, 0.775, 0.855, 0.935];
  function craneFrame(w, h, o) {
    let hV = h, G = groundFn(w, h, o);
    for (let k = 1.01; k <= 1.2001; k += 0.01) {
      const G2 = groundFn(w, h * k, o);
      let tankY = 0;
      for (const x of TANK_XS) tankY = Math.max(tankY, G2(x * w));
      if (tankY > h * 0.89 - 3) break;
      hV = h * k; G = G2;
    }
    return { hV, G };
  }
  function wardenState(S, tl) {
    const b = S.bossAt(tl), H = BOSS_S * S.L.u * SIZE_MUL[S.size];
    const q = makeQ({ t: tl, face: b.face, headFace: b.headFace, turnStep: b.turnStep, phase: S.phase, hp: S.hp, reduced: S.reduced, pose: b.pose, alt: b.alt, lean: b.lean, tilt: b.tilt, hit: 0 }, H);
    q.oz3 = num(b.oz, 0);
    return { x: b.x, gy: S.L.G(b.x), H, q };
  }
  function altFit(L, H, x0, x1, top, ext) {
    let gy = Infinity;
    for (let i = 0; i <= 12; i++) gy = Math.min(gy, L.G(lerp(x0, x1, i / 12)));
    return clamp((gy - L.h * 0.035 - ext * H) / (top * H), 0, 1);
  }
  // the views' layout at 874 x 402 (makeLayout :2158-2161, craneLayout :2182-2186): the fight camera's
  // tank height u and the craned ground G in this frame's pixels; the mega view's own eased u is not
  // needed (the Titan's s carries no pixel height, only its ground point)
  const VW = 874, VH = 402;
  const CRANE = craneFrame(VW, VH, { ground: (x01) => groundY01(ARENA, x01) });
  const LV = { w: VW, h: VH, G: CRANE.G, hV: CRANE.hV, u: battleU(VW, VH), cx: VW * 0.5 };

  // ---- the views' choreography, laid out as each build function lays it (size M: getScene's default,
  // :3626) ----
  // buildP1 (:2587, 2590-2608): the walk between xL and xR, the turns, its beats' weights
  const P1 = (() => {
    const S = { L: LV, size: 'M' };
    const L = S.L, w = L.w, cx = L.cx;
    const xL = cx - 0.045 * w, xR = cx + 0.045 * w;
    S.bossAt = (t) => {
      let x = xL;
      if (t < 0.2) x = xL; else if (t < 2.0) x = lerp(xL, xR, sm(ramp(t, 0.2, 2.0))); else if (t < 6.9) x = xR; else if (t < 8.7) x = lerp(xR, xL, sm(ramp(t, 6.9, 8.7))); else x = xL;
      const fAt = (u) => 1 - 2 * (sm(ramp(wrapT(u, 12), 6.2, 7.0)) - sm(ramp(wrapT(u, 12), 11.2, 11.95)));
      const f = fAt(t), ts = t >= 6.2 && t <= 7.0 ? (t - 6.2) / 0.8 : t >= 11.2 && t <= 11.95 ? (t - 11.2) / 0.75 : undefined;
      const walk = bump(t, 0.12, 0.3, 1.85, 2.05) + bump(t, 6.82, 7.0, 8.55, 8.75);
      return {
        x, face: f, headFace: fAt(t + 0.16), turnStep: ts, alt: 0,
        pose: {
          walk, phi: t * TAU * 1.12, walkDir: t < 4 ? 1 : -1,
          charge: bump(t, 1.95, 2.25, 2.92, 3.05) + bump(t, 8.85, 9.15, 9.82, 9.95),
          orb: (t < 3.05 ? ramp(t, 2.0, 2.95) : 0) + (t > 8.8 && t < 9.95 ? ramp(t, 8.9, 9.85) : 0),
          throw: bump(t, 2.98, 3.06, 3.35, 3.8) + bump(t, 9.88, 9.96, 10.25, 10.7),
          stomp: bump(t, 4.4, 5.15, 5.52, 5.6), slam: bump(t, 5.58, 5.62, 5.75, 6.15),
          blaze: bump(t, 2.0, 2.9, 3.05, 3.5) * 0.6 + bump(t, 8.9, 9.8, 9.95, 10.4) * 0.6,
        },
      };
    };
    return S;
  })();
  // buildP2 (:2701-2702, 2704-2720): the figure-eight, its Corona Flares' and its summon's weights
  const P2 = (() => {
    const S = { L: LV, size: 'M' };
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 12; S.phase = 2; S.hp = 0.5;
    const H = BOSS_S * L.u * SIZE_MUL[S.size], om = TAU / S.T;
    const kA = altFit(L, H, cx - 0.13 * w, cx + 0.13 * w, 0.71, 1.47);
    S.altK = kA;
    S.bossAt = (t) => {
      const c = Math.cos(om * t), fAt = (u) => clamp(Math.cos(om * u) * 3.2, -1, 1);
      return {
        x: cx + 0.13 * w * Math.sin(om * t), face: fAt(t), headFace: fAt(t + 0.18), lean: 0.06 * c, tilt: 0.05,
        oz: 56 * Math.sin(2 * om * t),                   // the figure-eight swings toward the camera and away
        alt: kA * H * (0.6 - 0.11 * Math.sin(2 * om * t)),     // (dipping as it comes near, climbing as it goes far)
        pose: {
          hover: 1,
          spread: bump(t, 1.3, 2.0, 2.6, 3.0) + bump(t, 8.3, 9.0, 9.6, 10.0),
          blaze: bump(t, 1.3, 2.4, 2.65, 3.3) + bump(t, 8.3, 9.4, 9.65, 10.3),
          raise: bump(t, 3.7, 4.1, 5.0, 5.4) * 0.8,
        },
      };
    };
    return S;
  })();
  // buildP3 (:2782-2783, 2785-2797): Totality's smaller loop, its arms raised, its Sunfire Orbs' weights
  const P3 = (() => {
    const S = { L: LV, size: 'M' };
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 10; S.phase = 3; S.hp = 0.2; S.dark = 0.62;
    const H = BOSS_S * L.u * SIZE_MUL[S.size], om = TAU / S.T;
    const kA = altFit(L, H, cx - 0.05 * w, cx + 0.05 * w, 0.39, 1.58);
    S.altK = kA;
    S.bossAt = (t) => ({
      x: cx + 0.05 * w * Math.sin(om * t), face: clamp(Math.cos(om * t) * 3.2, -1, 1), headFace: clamp(Math.cos(om * (t + 0.18)) * 3.2, -1, 1), lean: 0.03 * Math.cos(om * t),
      oz: 30 * Math.sin(2 * om * t),
      alt: kA * H * (0.34 + 0.05 * Math.sin(2 * om * t)),
      pose: {
        hover: 1, raise: 1 - bump(t, 4.0, 4.3, 5.3, 5.7),
        charge: bump(t, 4.3, 4.5, 4.85, 4.95), orb: t > 4.25 && t < 4.95 ? ramp(t, 4.3, 4.9) : 0,
        throw: bump(t, 4.9, 4.96, 5.25, 5.6), blaze: 0.7,
      },
    });
    return S;
  })();
  // buildMega (:3404-3405, 3409-3415): the Titan's sway, its Black Sun's turn and weights
  const PG = (() => {
    const S = { L: LV };
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 10; S.phase = 3;
    // it faces a little right; to hurl the Black Sun at the left flank it TURNS (3D yaw, head first)
    const fAt = (t) => lerp(0.3, -1, sm(ramp(wrapT(t, 10), 1.45, 2.15)) - sm(ramp(wrapT(t, 10), 3.3, 4.0)));
    S.titanAt = (t) => ({
      x: cx + Math.sin(t * TAU / 10) * 0.012 * w, face: fAt(t), headFace: fAt(t + 0.18),
      turnStep: t >= 1.45 && t <= 2.15 ? (t - 1.45) / 0.7 : t >= 3.3 && t <= 4.0 ? (t - 3.3) / 0.7 : undefined,
      pose: { charge: bump(t, 0.6, 1.0, 2.05, 2.25), orb: t > 0.6 && t < 2.25 ? ramp(t, 0.7, 2.1) : 0, launch: bump(t, 2.15, 2.3, 2.7, 3.3) },
    });
    return S;
  })();
  // The Corona Flares' first landing (coronaAt :2723-2732): the flares fly from the halo at tR
  const coronaFirst = (tR) => {
    const S = P2, L = S.L, w = L.w;
    let first = Infinity;
    const Wst = wardenState(S, tR), c = wardenPoint(Wst.x, Wst.gy, Wst.H, Wst.q, 0, -88);
    const g = L.h * 1.25, v0 = L.h * 0.95;
    for (let j = 0; j < 10; j++) {
      const an = -Math.PI / 2 + (j / 10) * TAU + 0.31;
      let x = c.x, y = c.y, vx = Math.cos(an) * v0, vy = Math.sin(an) * v0, tt = 0;
      const pts = [[x, y]];
      const dt = 1 / 90;
      while (tt < 3) { tt += dt; vy += g * dt; x += vx * dt; y += vy * dt; pts.push([x, y]); if (y >= L.G(x)) break; if (x < -60 || x > w + 60) { tt = 99; break; } }
      if (tt > 3) continue;
      first = Math.min(first, pts.length * dt);
    }
    return tR + first;
  };

  // ---- the views' loops, each attack beat held as a stand (its weights at rest) ----
  // The view's pose at loop time lt, in its pixels: what its bossAt / titanAt give, every attack's
  // weights at rest (viewP3's arms raised, its Totality stance); the summon's raise stays in viewP2's loop
  // (no record calls the Sentinels; the approved loop raises the arms for them every 12 s), and the Titan
  // faces a little right between its Black Suns (:3409: fAt with no turn, 0.3).
  const REST = { p1: { charge: 0, orb: 0, throw: 0, stomp: 0, slam: 0, blaze: 0 }, p2: { spread: 0, blaze: 0 }, p3: { raise: 1, charge: 0, orb: 0, throw: 0 }, mega: { charge: 0, orb: 0, launch: 0 } };
  const PERIOD = { p1: 12, p2: 12, p3: 10, mega: 10 };
  function viewAt(view, lt) {
    const b = view === 'mega' ? PG.titanAt(lt) : (view === 'p1' ? P1 : view === 'p2' ? P2 : P3).bossAt(lt);
    const P = Object.assign({}, b, { pose: Object.assign({}, b.pose, REST[view]) });
    if (view === 'mega') { P.face = 0.3; P.headFace = 0.3; P.turnStep = undefined; }
    if (P.turnStep === undefined) delete P.turnStep;
    return P;
  }

  // ---- the attack beats ---------------------------------------------------------------------------
  // Each beat is a window of its view's own timeline: a0 its first weight's start (the record's t0:
  // nothing is anticipated, C9-F2), ai the first of its shells landing (the record's impactAt), aE its
  // weights at rest again. Its weights are read from the view's own bossAt / titanAt at the art time A,
  // which is time-scaled into [t0, impactAt] and runs at the art's speed after it. They are overlays:
  // the loop plays on under them (the art's own walks and turns go on over its beats' edges), so an
  // attack never moves the boss along its path.
  //   Sunfire Orbs (viewP1 :2595-2599, 2611-2612: the charge from 1.95, the release at 3.05, the first
  //   orb landing tf 1.5 s later, the throw at rest by 3.8; at the left 6.9 s later): its window for
  //   the side it throws at; Totality's (viewP3 :2791-2794, 2814-2817: the arms down from 4.0, the
  //   release at 4.95, 1.2 s in the air, the arms raised again by 5.7).
  //   Temple Stomp (viewP1 :2600, 2614-2618: its strips from 4.1, the lift from 4.4, the slam at 5.6,
  //   at rest by 6.15: the art's lead is the server's 1.5 s).
  //   Corona Flare (viewP2 :2713-2715, 2743: the halo spreading from 1.3 and 8.3, the flares leaving it
  //   at 2.6 and 9.6, its first landing coronaFirst's): the window nearer the loop's moment.
  //   Black Sun (viewMega :3410-3414, 3418-3420: the charge from 0.6, the turn to the flank at
  //   1.45-2.15, the launch at 2.25, the turn back by 4.0, the burst at 6.0).
  const ORBS1 = { [1]: { a0: 1.95, ai: 3.05 + 1.5, aE: 3.8 }, [-1]: { a0: 8.85, ai: 9.95 + 1.5, aE: 10.7 } };
  const ORBS3 = { a0: 4.0, ai: 4.95 + 1.2, aE: 5.7 };
  const STOMP = { a0: 5.6 - 1.5, ai: 5.6, aE: 6.15 };
  const CORONA = [{ a0: 1.3, ai: coronaFirst(2.6), aE: 3.3 }, { a0: 8.3, ai: coronaFirst(9.6), aE: 10.3 }];
  const BLACK = { a0: 0.6, ai: 6.0, aE: 4.0 };
  // DERIVED (the approved views show no such beat; for the owner at G1): the Titan's Sunfire Orbs (the
  // Black Sun's beat with no Black Sun forming, the orbs landing the phase-1 volley's 1.5 s after the
  // launch's release), its Corona Flare (the halo's spread as its arms' reach, :568 treach, the Titan's
  // own outward arms: makeQ blends no spread into a Titan's arms) and its Temple Stomp (phase 1's lift
  // and slam: its feet hang over its tiers, its body slams down); the Sun Chakrams (no approved
  // choreography): its six arms flaring out as the fusion's reveal flares them (:3010, a 0.35 s rise and
  // a 0.5 s fall) from the throw, held while the chakrams arc over their 1.6 s.
  const TORBS = { a0: 0.6, ai: 2.25 + 1.5, aE: 4.0 };
  const CHAKRAM = { a0: 0, ai: 1.6, aE: 2.1 };
  // the side of the stage a marker lies on
  const sideOf = (m) => (x01Of(m.k === 'strip' ? (m.x0 + m.x1) / 2 : m.x) < 0.5 ? -1 : 1);
  // DERIVED where the art shows one case: the Sunfire Orbs fly at the side the boss faces (the art throws
  // each volley facing its side: "turning to face whichever flank it attacks", the roster); facing away it
  // turns to face them first, at viewP1's own turn rate (:2593, 0.8 s for the whole swing; its head
  // leading 0.16 s, Totality's 0.18 s, :2594, 2789), the turn time-scaled with the beat, and after the
  // beat turns back to its loop's face at the same rate; at several targets, at those on the side it
  // faces (else the first). The Black Sun turns the Titan to its circle's flank (the art's own turn; at
  // the right flank it turns right).
  const TURN = 0.8;
  function beatOf(kind, view) {
    if (view === 'p1') return kind === 'orbs' ? { beat: 'orbs1', face: 'turn', lead: 0.16 } : kind === 'stomp' ? { beat: 'stomp', W: STOMP } : null;
    if (view === 'p2') return kind === 'corona' ? { beat: 'corona' } : null;
    if (view === 'p3') return kind === 'orbs' ? { beat: 'orbs3', W: ORBS3, face: 'turn', lead: 0.18 } : null;
    if (view === 'mega') {
      return kind === 'black' ? { beat: 'black', W: BLACK, face: 'art' } : kind === 'orbs' ? { beat: 'torbs', W: TORBS, face: 'art' }
        : kind === 'chakram' ? { beat: 'chakram', W: CHAKRAM } : kind === 'corona' ? { beat: 'tcorona', W: CORONA[0] } : kind === 'stomp' ? { beat: 'tstomp', W: STOMP } : null;
    }
    return null;
  }
  // the overlay's art time at t, and the moment of an art time
  const artT = (o, t) => (t <= o.gi ? o.a0p + (o.sigma * (t - o.g0)) / 1000 : o.ai + (t - o.gi) / 1000);
  const tOf = (o, A) => (A <= o.ai ? o.g0 + ((A - o.a0p) / o.sigma) * 1000 : o.gi + (A - o.ai) * 1000);
  function lay(ctx, kind, view, a) {
    const B = beatOf(kind, view);
    if (!B || !a.markers.length) return null;
    // the pose the record finds (its loop's or its move's: the facing beats share one slot, so no other
    // beat holds the face then)
    const cur = poseV(ctx, a.t0, false);
    let W = B.W, side = null, turnD = 0;
    if (B.face) {
      const faces = cur.face > 0 ? 1 : -1;
      side = B.beat === 'black' ? sideOf(a.markers[0]) : a.markers.some((m) => sideOf(m) === faces) ? faces : sideOf(a.markers[0]);
    }
    if (B.beat === 'orbs1') W = ORBS1[side];
    if (B.beat === 'corona') {
      const run = runAt(ctx.runs, a.t0);
      const lt = run.type === 'loop' && run.view === 'p2' ? wrapT(run.tau0 + (a.t0 - run.g0) / 1000, 12) : CORONA[0].a0;
      const off = (w) => Math.abs(wrapT(lt - w.a0 + 6, 12) - 6);
      W = off(CORONA[1]) < off(CORONA[0]) ? CORONA[1] : CORONA[0];
    }
    const lead = B.lead || 0;
    // the turn's length: the swing its body or its head has left to make, whichever is longer
    const swing = (P) => Math.max(Math.abs(side - P.face), Math.abs(side - P.headFace));
    if (B.face === 'turn') turnD = (TURN * swing(cur)) / 2;
    // with a turn, the head starts it (lead s before the body) at t0, the body ends it at the beat's start
    const a0p = W.a0 - (turnD > 0 ? turnD + lead : 0);
    const o = { kind, beat: B.beat, face: B.face || null, lead, side, g0: a.t0, gi: a.impactAt, a0: W.a0, a0p, tb: W.a0 - turnD, ai: W.ai, aE: W.aE, back: 0, gEnd: 0, f0: cur.face, h0: cur.headFace };
    o.sigma = (o.ai - a0p) / ((o.gi - o.g0) / 1000);
    if (B.face === 'turn') o.back = (TURN * swing(poseV(ctx, tOf(o, o.aE), false))) / 2;
    o.gEnd = tOf(o, o.aE + o.back);
    return o;
  }
  // the beat's weights at art time A, into P.pose. A beat's blaze (the glow of its eyes and glyphs) is
  // the larger of its own and the pose's under it: in its view's loop that is the art's own (the loops'
  // blaze at rest is 0), and where a beat plays on over a move into Totality (whose loop blazes 0.7)
  // it hands the glow back without a pop. The Titan's Corona Flare leaves the Titan's own glow
  // (titanQ's, :3402) as it is: it flares the arms only.
  function fieldsAt(o, A, P) {
    const w = P.pose;
    if (o.beat === 'orbs1') { const q = P1.bossAt(A).pose; w.charge = q.charge; w.orb = q.orb; w.throw = q.throw; w.blaze = Math.max(w.blaze || 0, q.blaze); }
    else if (o.beat === 'orbs3') { const q = P3.bossAt(A).pose; w.raise = (w.raise || 0) * q.raise; w.charge = q.charge; w.orb = q.orb; w.throw = q.throw; }
    else if (o.beat === 'stomp' || o.beat === 'tstomp') { const q = P1.bossAt(A).pose; w.stomp = q.stomp; w.slam = q.slam; }
    else if (o.beat === 'corona') { const q = P2.bossAt(A).pose; w.spread = q.spread; w.blaze = Math.max(w.blaze || 0, q.blaze); }
    else if (o.beat === 'tcorona') { const q = P2.bossAt(A).pose; w.reach = Math.max(w.reach || 0, q.spread); }
    else if (o.beat === 'black' || o.beat === 'torbs') { const q = PG.titanAt(A).pose; w.charge = q.charge; w.orb = o.beat === 'black' ? q.orb : 0; w.launch = q.launch; }
    else if (o.beat === 'chakram') w.reach = Math.max(w.reach || 0, bump(A, 0, 0.35, 1.6, 2.1));
  }
  // the face the beat holds, its head's, its feet stepping through the beat's own turns (the loop's
  // steps held while the beat holds the body)
  function facingAt(o, A, P) {
    let ts, held;
    if (o.face === 'art') {
      // viewMega's own turn, read from its face, lerp(0.3, -1, w) (:3410), blended over the loop's
      const q = PG.titanAt(A), w = (0.3 - q.face) / (0.3 + 1), wh = (0.3 - q.headFace) / (0.3 + 1);
      P.face = lerp(P.face, o.side, w);
      P.headFace = lerp(P.headFace, o.side, wh);
      ts = q.turnStep; held = w > 0;
    } else {
      // the beat takes the body at t0 (from the face it has then, so a loop's own turn under it never
      // carries it off) and turns it to the side by the beat's start; after the beat it hands it back to
      // the loop's face, wherever the loop has turned it meanwhile; the head likewise, lead s earlier
      const own = (x, v0, loop) => (x < o.aE ? lerp(v0, o.side, sm(ramp(x, o.tb, o.a0))) : lerp(loop, o.side, 1 - sm(ramp(x, o.aE, o.aE + o.back))));
      P.face = own(A, o.f0, P.face);
      P.headFace = own(A + o.lead, o.h0, P.headFace);
      ts = A >= o.tb && A < o.a0 ? (A - o.tb) / (o.a0 - o.tb) : o.back > 0 && A >= o.aE && A < o.aE + o.back ? (A - o.aE) / o.back : undefined;
      held = true;
    }
    if (ts !== undefined) P.turnStep = ts; else if (held) delete P.turnStep;
  }
  const ORDER = ['stomp', 'corona', 'chakram', 'orbs', 'black'];
  function overlaid(ctx, run, t, P) {
    for (const kind of ORDER) {
      const o = lastOverlay(ctx.overlays, run, t, kind);
      if (!o || !(t < o.gEnd)) continue;
      const A = artT(o, t);
      fieldsAt(o, A, P);
      if (o.face) facingAt(o, A, P);
    }
    return P;
  }

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts:
  //   stand {g0, view}               the entrance (phase 1's stance), the merge (the Titan's)
  //   loop  {g0, view, tau0}         the view's loop from loop time tau0
  //   move  {g0, g1, view, from, to} a phase change's transition, from the pose it cuts
  // and every attack's beat as an overlay over them, on over a phase change's move and the loop after
  // it (lastOverlay), one of a kind at a time (the first wins; the facing beats, Sunfire Orbs and the
  // Black Sun, share one). The Shadow Meteors play no beat: they fall from the eclipse while the arms
  // stay raised in Totality's stance. The Titan stays on its stage (spec 3.0) and plays nothing during
  // the fusion's 6 s (its cinema draws them).
  // The runs are laid first (no attack changes them: a move takes its pose without the beats, and
  // only a move or the merge makes the body busy), then every attack over them with the view, form and
  // busy it was thrown in. So a facing beat sees the moves still to come: a phase change after its
  // record turns the body under it, and the beat turns back to that move's face, not to the loop's it
  // was thrown over.
  const WEAPONS = { sunfire_orbs: 'orbs', temple_stomp: 'stomp', corona_flare: 'corona', black_sun: 'black', sun_chakrams: 'chakram' };
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const ctx = { runs, overlays, startAt };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1' });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', tau0: 0 });
    const endAt = R.end ? R.end.at : Infinity;
    const ev = recordEvents(R, WEAPONS);
    let busy = -Infinity, view = 'p1', mega = false;
    const thrown = [];
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema draws those 6 s, and the
        // Titan then floats over the stage and loops
        const megaT0 = e.at + MERGE_MS;
        cut(runs, e.at);
        runs.push({ type: 'stand', g0: e.at, view: 'mega', merge: true });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', tau0: 0 });
        busy = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;
        const g0 = Math.max(e.at, busy), g1 = g0 + TRANSITION_MS;
        const from = poseV(ctx, g0, false), ov0 = ovFrom(runs, g0);   // a beat laid before it plays on over it
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, from, to: viewAt(next, 0), ov0 });
        runs.push({ type: 'loop', g0: g1, view: next, tau0: 0, ov0 });
        busy = g1; view = next;
        continue;
      }
      thrown.push({ a: e.a, view, mega, busy });
    }
    const lastEnd = { face: -Infinity, stomp: -Infinity, corona: -Infinity, chakram: -Infinity };
    for (const { a, view: v, mega: m, busy: b } of thrown) {
      const kind = WEAPONS[a.weapon], slot = kind === 'orbs' || kind === 'black' ? 'face' : kind;
      if (!(a.impactAt > a.t0) || a.t0 < lastEnd[slot] || (m && a.t0 < b)) continue;
      const o = lay(ctx, kind, v, a);
      if (!o) continue;
      overlays.push(o);
      lastEnd[slot] = o.gEnd;
    }
    return ctx;
  }

  // ---- evaluation ---------------------------------------------------------------------------------
  // A phase change (spec 3.0: 2 s, the boss's own transition move; DERIVED, the art has none): an eased
  // blend of the pose it cuts and the next view's loop start (the figure-eight's at the stage's middle,
  // facing right; Totality's there), every weight blended (the levitation's hover lifts it off the dais:
  // it ascends), the walk's stride held where the walk fades, a turn's step finished.
  const NUMS = ['x', 'face', 'headFace', 'alt', 'lean', 'tilt', 'oz'];
  function movePose(run, t) {
    const k = c01((t - run.g0) / (run.g1 - run.g0)), e = sm(k), A = run.from, Z = run.to;
    const P = { pose: {} };
    for (const f of NUMS) if (A[f] !== undefined || Z[f] !== undefined) P[f] = lerp(A[f] !== undefined ? A[f] : 0, Z[f] !== undefined ? Z[f] : 0, e);
    for (const f of new Set([...Object.keys(A.pose), ...Object.keys(Z.pose)])) {
      if (f === 'phi' || f === 'walkDir') P.pose[f] = A.pose[f] !== undefined ? A.pose[f] : Z.pose[f];
      else P.pose[f] = lerp(A.pose[f] || 0, Z.pose[f] || 0, e);
    }
    if (A.turnStep !== undefined && k < 1) P.turnStep = lerp(A.turnStep, 1, e);
    return P;
  }
  // the pose at t in the view's terms (its pixels), the beats over it or not
  function poseV(ctx, t, ov = true) {
    const run = runAt(ctx.runs, t);
    let P;
    if (run.type === 'stand') P = viewAt(run.view, 0);
    else if (run.type === 'loop') P = viewAt(run.view, wrapT(run.tau0 + (t - run.g0) / 1000, PERIOD[run.view]));
    else P = movePose(run, t);
    return ov ? overlaid(ctx, run, t, P) : P;
  }
  // The module-shaped pose: the s the views hand draw / drawMega, x and groundY as frame fractions (x01 of
  // the frame's width, groundY01 of the craned arena's height), alt in tank heights, t the fight's clock
  // (the views hand draw their loop time, so their bobs and breathing restart at every loop's wrap; the
  // fight's never do), phase the fight's, size the fight's (none for the Titan, drawn at its own). The
  // drawing side adds x = x01 w, groundY = groundY01 h, alt x u, u, hp (the fight's health) and reduced.
  const FIELDS = ['face', 'headFace', 'turnStep', 'lean', 'tilt', 'oz'];
  function normal(P, tSec, phase, size, mega) {
    const out = { t: tSec, x01: P.x / LV.w, groundY01: LV.G(P.x) / LV.hV };
    for (const f of FIELDS) if (P[f] !== undefined) out[f] = P[f];
    out.pose = Object.assign({}, P.pose);
    if (P.alt !== undefined) out.alt = P.alt / LV.u;
    out.phase = phase;
    if (!mega) out.size = size;
    out.mega = mega;
    return out;
  }
  function art(ctx, t, phase, size, mega) {
    return normal(poseV(ctx, t), (t - ctx.startAt) / 1000, phase, size, mega);
  }
  // the pose drawn at the world frame (12,000 x 5,520 px, one tank height U), as draw (:3719-3729) and
  // drawMega (:3736-3742) draw it, up to the rig they hand the figure (drawWardenFigure :1313-1316), at health hp
  function placed(a, hp = 1) {
    const s = { t: a.t, x: a.x01 * FW, groundY: a.groundY01 * FH, u: U, hp, reduced: false, pose: Object.assign({}, a.pose) };
    for (const f of [...FIELDS, 'phase']) if (a[f] !== undefined) s[f] = a[f];
    if (a.alt !== undefined) s.alt = a.alt * U;
    if (!a.mega) s.size = a.size;
    const H = a.mega ? titanRigH(U) : BOSS_S * U * SIZE_MUL[s.size];
    const q = a.mega ? titanQ(s, H) : makeQ(s, H);
    if (!a.mega && s.oz != null) q.oz3 = num(s.oz, 0);
    const k = H / 100;
    q.altU = q.alt / k;
    return { s, q, k, rig: wardenRig(q) };
  }
  // figPt's perspective factor (:1331) at a figure-frame point
  const persp = (p) => { const c = mv(CAM0, p[0], p[1], p[2]); return F3 / Math.max(F3 * 0.25, F3 - c[2]); };
  // The act (DERIVED: the views pose it with weights, never an act): read from the weights as the
  // module's own actPose (:598-612) names them: an attack's weights 'attack', the halo's spread, the
  // raised arms (the summon, Totality's stance) and the Titan's reach 'special', a walk or a turn 'move',
  // the levitation 'fly', else 'idle'.
  function actOf(a) {
    const w = a.pose || {};
    if (['charge', 'orb', 'throw', 'launch', 'stomp', 'slam'].some((k) => w[k] > 0)) return 'attack';
    if (['spread', 'raise', 'reach'].some((k) => w[k] > 0)) return 'special';
    if (w.walk > 0 || a.turnStep !== undefined) return 'move';
    return w.hover >= 0.5 ? 'fly' : 'idle';
  }
  // ---- the bone frames (ruling C10-N13): public/wb/boss-script.js and boss-warden.js hold this same code -------------
  // Fb = [T.m diag(kx, ky, kz) | T.p]: the rig's frame T of a piece (design units), its axes scaled to world units
  // (k = 1 / K0, K0 the world units a design unit) and a stretched piece's y (a limb shaft) by its drawn length over
  // its rest length L0 too; a bone's m is K0 (CAM0 Fb)
  const fbOf = (T, kx, ky, kz) => { const m = T.m, p = T.p; return [m[0] * kx, m[1] * ky, m[2] * kz, p[0], m[3] * kx, m[4] * ky, m[5] * kz, p[1], m[6] * kx, m[7] * ky, m[8] * kz, p[2]]; };
  function boneM(Fb, K0) {
    const C = CAM0, m = new Array(12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i * 4 + j] = K0 * (C[i * 3] * Fb[j] + C[i * 3 + 1] * Fb[4 + j] + C[i * 3 + 2] * Fb[8 + j]);
    return m;
  }
  const WD_ARMS = { arm1: 'UL', arm2: 'UR', arm3: 'LL', arm4: 'LR' }, WD_TIER0 = [0, 3, 5];
  // One part's frames (BONES.warden[part]'s ids; null where the module draws nothing of the bone), from the rig the
  // module draws: addWarden's legs, hips, tabard, torso, chest, head, fins, crest spikes, halo, pauldrons and arms
  // (addArm), the worn relics (relicSockets, addRelic) and the Titan's tiers (addTiers)
  function wdFrames(rig, q, mega, K0, part) {
    const k = 1 / K0, F = {}, st = q.stage, suit = q.suit || {}, s3 = rig.s3;
    const rigid = (T) => fbOf(T, k, k, k);
    const seg = (a, b, hint, L0) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1e-3; return fbOf({ m: mAlign(d, hint), p: a }, k, (L / L0) * k, k); };
    const joint = (p, d, hint) => rigid(tf(p[0], p[1], p[2], mM(mAlign(d, hint), mSc(s3, s3, s3))));
    const hdOf = (A) => n3(A.h[0] - A.e[0], A.h[1] - A.e[1], A.h[2] - A.e[2]);
    if (part === 'body') {
      const { root, hips, torso, head, halo } = rig, chestT = tMov(torso, 0, q.breathe * 0.6, 0), spinT = tRot(halo, mZ(q.spin));
      F.body_hips = rigid(hips);
      F.body_tabard = rigid(tM(tMov(hips, 0, -37, 14.2), { m: mM(mZ(q.tabardRoll), mX(-q.tabard)), p: [0, 0, 0] }));
      F.body_torso = rigid(torso);
      F.body_chest = rigid(chestT);
      F.body_head = rigid(head);
      F.body_fin0 = st >= 3 ? null : rigid(head);
      F.body_fin0broken = st >= 3 ? rigid(head) : null;
      F.body_spike0 = suit.crown || st >= 4 ? null : rigid(head);
      F.body_spike4 = suit.crown || st >= 3 ? null : rigid(head);
      F.body_halo = rigid(spinT);
      F.body_haloCore = rigid(halo);
      F.body_haloGap3 = st >= 3 ? null : rigid(spinT);
      F.body_haloGap4 = st >= 4 ? null : rigid(spinT);
      for (let s = 0; s < 2; s++) {
        const sd = s ? 1 : -1, id = 'body_pauld' + (s ? 'R' : 'L'), lead = (sd < 0) === (q.mw < 0.5);
        if (s === 0 ? suit.pauldL : suit.pauldR) {
          F[id] = rigid(tMov(tPiv(chestT, sd * 30, -66, 0, mZ(sd * 0.06)), sd * 30, -66, 0));
          F[id + 'base'] = null; F[id + 'chip'] = null; F[id + 'spike'] = null;
        } else {
          const PT = rigid(tPiv(chestT, sd * 30, -66, 0, mZ(sd * 0.08 * c01(q.open))));
          F[id] = PT; F[id + 'base'] = st >= 2 && lead ? null : PT; F[id + 'chip'] = st >= 2 && lead ? PT : null; F[id + 'spike'] = st >= 3 && lead ? null : PT;
        }
      }
      const hint = mv(root.m, 0, 0, 1);
      for (const L of rig.legs) {
        const x = L.sd < 0 ? 'L' : 'R';
        F['body_thigh' + x] = seg(L.hip, L.knee, hint, 16.6);
        F['body_shin' + x] = seg(L.knee, L.ank, hint, 16.6);
        F['body_knee' + x] = joint(L.knee, n3(L.ank[0] - L.knee[0], L.ank[1] - L.knee[1], L.ank[2] - L.knee[2]), hint);
        F['body_foot' + x] = rigid(L.foot);
      }
      const hintM = mv(torso.m, 0, 0, 1);
      for (const key of ['ML', 'MR']) {
        const A = (key === 'ML' ? suit.armL : suit.armR) ? rig.arms[key] : null, p = 'body_' + key;
        if (!A) { F[p + 'upper'] = null; F[p + 'elbow'] = null; F[p + 'fore'] = null; F[p + 'hand'] = null; continue; }
        const hd = hdOf(A);
        F[p + 'upper'] = seg(A.s, A.e, hintM, 20); F[p + 'elbow'] = joint(A.e, hd, hintM); F[p + 'fore'] = seg(A.e, A.h, hintM, 20); F[p + 'hand'] = joint(A.h, hd, hintM);
      }
      F.body_ring = suit.arc0 || suit.arc1 || suit.arc2 || suit.arc3 ? rigid(tRot(halo, mZ(q.ringSpin || 0))) : null;
      for (let n = 0; n < 6; n++) F['body_tier' + n] = null;
      if (mega && q.tiers > 0.01) {
        const rows = [[-25, 0, 25], [-13, 13], [0]], t = q.t, alt = q.altU || 0;
        for (let j = 0; j < 3; j++) for (let c = 0; c < rows[j].length; c++) {
          const x = rows[j][c] * s3, rise = c01(q.tiers * 1.6 - j * 0.25 - c * 0.1), y = lerp(10, -alt + 6 + j * 7 * s3 * 0.9, eo(rise)) + Math.sin(t * 1.3 * q.mo + j * 1.7 + c) * 1.2;
          F['body_tier' + (WD_TIER0[j] + c)] = rigid(tf(x, y, (c - (rows[j].length - 1) / 2) * 3 - j * 2, mM(mY(0.12 * Math.sin(j + c)), mSc(s3, s3, s3))));
        }
      }
      return F;
    }
    const key = WD_ARMS[part];
    if (!key) throw new RangeError('warden: no part ' + String(part) + ' (the parts: body, arm1, arm2, arm3, arm4)');
    const A = rig.arms[key], hint = rig.fwdT, hd = hdOf(A), p = part + '_', broken = st >= 4 && key === (q.mw < 0.5 ? 'LL' : 'LR');
    F[p + 'upper'] = seg(A.s, A.e, hint, 20);
    F[p + 'elbow'] = joint(A.e, hd, hint);
    F[p + 'fore'] = broken ? null : seg(A.e, A.h, hint, 20);
    if (key[0] === 'U') {
      const open = q.open > 0.5;
      F[p + 'handFist'] = open ? null : joint(A.h, hd, hint);
      F[p + 'handOpen'] = open ? joint(A.h, hd, hint) : null;
      return F;
    }
    F[p + 'hand'] = broken ? null : joint(A.h, hd, hint);
    const Lf = Math.hypot(A.h[0] - A.e[0], A.h[1] - A.e[1], A.h[2] - A.e[2]);
    F[p + 'stump'] = broken ? seg(A.e, [A.e[0] + hd[0] * Lf * 0.42, A.e[1] + hd[1] * Lf * 0.42, A.e[2] + hd[2] * Lf * 0.42], hint, 8) : null;
    F[p + 'chakram'] = (key === 'LL' ? suit.chakL : suit.chakR) ? rigid(tRot(handT(A, hint), mZ(q.t * 5.5 * q.mo))) : null;
    return F;
  }
  // the hp each damage stage is drawn at (tools/worldboss/hitshapes.mjs STAGE_HP, ruling C10-N13 A1): the rig reads
  // its health only through the stage (stageOf)
  const HP_OF = { 1: 0.83, 2: 0.5, 3: 0.2, 4: 0.05 };
  function derive(a, stage) {
    const { s, q, k, rig } = placed(a, HP_OF[stage]);
    const frame = (j, b) => {
      const p = figPt(s.x, s.groundY, k, j), e = figPt(s.x, s.groundY, k, b);
      return { x01: p.x / FW, y01: p.y / FH, rot: Math.atan2(e.y - p.y, e.x - p.x), scale: persp(j) };
    };
    const body = frame(tP(rig.hips, 0, -50, 0), tP(rig.hips, 0, -100, 0));
    const arm = (n) => frame(rig.arms[n].s, rig.arms[n].h);
    const facing = q.mw < 0.5 ? 1 : -1, act = actOf(a), mega = !!a.mega;
    // the bones (the header): one part's frames when first asked for (each part alone, ruling C10-N19 (2))
    const bones = (part) => {
      if (!Object.prototype.hasOwnProperty.call(BONES.warden, part)) throw new RangeError(`boss-script: warden has no part ${String(part)}`);
      const F = wdFrames(rig, q, mega, k, part), out = {};
      for (const id of Object.keys(BONES.warden[part])) { const Fb = F[id]; out[id] = Fb ? { m: boneM(Fb, k), w: null } : null; }
      return out;
    };
    return {
      x01: body.x01, y01: body.y01, r01: ((a.mega ? MEGA_X : BOSS_S * SIZE_MUL[s.size]) * U) / 2 / FH, facing, act, plane: 'play', hidden: false,
      parts: { body, arm1: arm('UL'), arm2: arm('UR'), arm3: arm('LL'), arm4: arm('LR') },
      key: (a.mega ? 'mega-' : '') + act + (facing < 0 ? '-l' : '-r'),
      bones, cam: { ox: s.x, oy: s.groundY, D: F3, mn: 0.25, kz: 1 / k }, clip: null,
    };
  }
  // The weak spot: the eclipse core in the chest (wardenRig's core, :810), its circle the core's gold
  // ring (coreArt :955-958: R0 7.2, the ring's outer edge 1.42 R0) at its drawn scale, narrowed to the
  // ring's equal area as the housing turns from the camera (its normal, coreT :811, as the light reads it
  // :1109). Exposed in Totality and in the Titan (makeQ's expose 1 in phase 3, :639; titanQ's 0.6), where
  // the core blazes brighter (spec 3.5): DERIVED, the circle grows as the core's inner light does (its
  // glow's strength at the pulse's mean, 0.30 + 0.16 x 0.5, gaining 0.16 x expose, :1113; R16: exposure
  // is in r01).
  const CORE_R = 7.2 * 1.42, GLOW0 = 0.30 + 0.16 * 0.5, GLOW_EXPOSE = 0.16;
  function weak(a) {
    const { s, q, k, rig } = placed(a);
    const c = figPt(s.x, s.groundY, k, rig.core), n = mv(CAM0, ...mv(rig.coreT.m, 0, 0, 1));
    const r = CORE_R * k * rig.s3 * persp(rig.core) * Math.sqrt(Math.max(0, n[2])) * (1 + (GLOW_EXPOSE * q.expose) / GLOW0);
    return { x01: c.x / FW, y01: c.y / FH, r01: r / FH, exposed: q.expose > 0 };
  }
  return { plan, art, derive, weak };
})();
