#!/usr/bin/env node
// The World Boss fault-injection sweep (Plan S task S26; spec 12.4).
//
//   node tools/worldboss/fault-injection.mjs                 every mutation
//   node tools/worldboss/fault-injection.mjs --only <id>     one (the flag may be
//                                                            repeated, or given a
//                                                            comma-separated list)
//   node tools/worldboss/fault-injection.mjs --list          the ids, guards and suites
//   node tools/worldboss/fault-injection.mjs --check         every anchor, nothing run
//   node tools/worldboss/fault-injection.mjs --logs <dir>    keep each run's output there
//
// Spec 12.4 asks for every guard of the World Boss to be removed once and
// caught by a suite. Each entry of MUTATIONS below is one guard taken out by
// an exact-anchor edit, {id, guard, file, find, replace, suite}: `find` must
// occur exactly once in `file`, or the sweep stops before it runs anything,
// because an anchor that matches twice could break the wrong line and one
// that matches nothing proves nothing. Each mutation is made in a scratch
// copy of the working tree, the named suite is run there, and a non-zero
// exit that names a failing check is CAUGHT. Anything else is MISSED, and
// the sweep exits 1 when anything is. It exits 2 on a fault of its own (an
// anchor, a list fault, a suite it could not start), and 128 plus the
// signal's number when a signal stops it (final review FR-68, FR-69).
//
// THE SCRATCH COPY. A `git worktree` of the commit this run started at, under
// a fresh fs.mkdtempSync(os.tmpdir()/cc-wb-fi-) directory, so two sessions
// sweeping at once never share one, and nothing is ever written to the
// checkout itself. The tracked files that differ from that commit in the
// checkout are copied over it (read once, at the start), so a test just added
// for a guard the last sweep missed is in the copy before it is committed.
// Untracked files are not: the checkout holds other sessions' work, and no
// suite here needs one. Every run, the baselines included, gets a worktree of
// its own, which is removed when the suite is done: a suite that leaves a
// file behind can never change the next one's answer.
//
// WHY A BASELINE (ruling RL-16). A fresh worktree has no node_modules, so a
// suite that imports a package would fail to load, and every mutation would
// read CAUGHT without its guard ever having been looked at. So the checkout's
// node_modules is linked into each worktree, each named suite is first run
// there unmutated and must pass, and a failure counts as CAUGHT only when the
// output names a failing check (a "FAIL" line, as every suite here prints)
// and is no module, missing-file or syntax error. A watchdog's "timed out"
// line is no check either, and a suite stopped at its limit or ended by a
// signal is MISSED: a hang proves only that something hung.
//
// The camera's two guards of 12.4 (the z_base floor and the clamp at the
// world's ends) are Plan C's C5 fault injections, and house rule 27's are
// Plan R's R4; neither is repeated here.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The suites a mutation may name, run exactly as test/run-all.sh runs them.
// None reads PORT or WS: the self-hosted ones ask the OS for free ports.
const SUITES = {
  wb_fight: ['test/wb_fight.mjs'],
  wb_protocol: ['test/wb_protocol.mjs'],
  wb_wire: ['test/wb_wire.mjs'],
  wb_recovery: ['test/wb_recovery.mjs'],
  wb_alerts: ['test/wb_alerts.mjs'],
  wb_dev: ['test/wb_dev.mjs'],
  wb_push: ['test/wb_push.mjs'],
  game_core_wb: ['test/game_core_wb.mjs'],
  house_rules: ['test/house-rules.mjs'],
  // The load test's fast half (final review R-5): its servers take free ports
  // whatever PORT says, and it needs no WB_LOAD.
  wb_load_guards: ['test/wb_load.mjs', '--guards'],
  // The tuning harness's own suite (final review R-2): its gate case spawns a
  // one-cell dry run on a temporary copy of the tuning.
  wb_sim: ['test/wb_sim.mjs'],
  // The push switches in a real page (wb_ui's block c19 alone; ruling
  // C10-N44): headless Chrome against a server of its own on a free port.
  wb_ui_c19: ['test/wb_ui.mjs', '--only', 'c19'],
};
// A suite stopped past its limit is MISSED, never CAUGHT, and its process
// group is killed (it is this sweep's own child, started in a group of its
// own). The baseline gets RUN_LIMIT_MS; a mutated run ten times what its
// baseline took, and never under two minutes, so a guard whose removal hangs
// a suite (a loop waiting for a shell that never lands) costs minutes, not
// twenty of them, and is reported as the hang it is.
const RUN_LIMIT_MS = 20 * 60 * 1000;
const limitAfter = (baselineMs) => Math.min(RUN_LIMIT_MS, Math.max(2 * 60 * 1000, 10 * baselineMs));

const NL = '\n';
const F = 'server/worldboss/fight.js';
const E = 'server/worldboss/event.js';
const P = 'server/worldboss/persist.js';
const IX = 'server/worldboss/index.js';

// ---- The mutations (spec 12.4, in its order) ----------------------------------------
// `guard` is 12.4's own words for what the mutation takes out. Where a guard
// has more than one door (a check and its tolerance, a filter and the gate
// that holds it back), each door is taken out on its own.
const MUTATIONS = [
  // The reload (5.6): refused before lastFireAt + 5,000 - 300, and the next
  // reload counted from max(now, lastFireAt + 5,000).
  { id: 'reload-check', guard: 'the reload check', file: F, suite: 'wb_fight',
    find: "else if (s.lastFireAt !== null && t < s.lastFireAt + COOLDOWN_MS - COOLDOWN_TOL_MS) why = 'reload';",
    replace: "else if (false) why = 'reload';" },
  { id: 'reload-tolerance', guard: 'the reload check: its 300 ms tolerance', file: F, suite: 'wb_fight',
    find: "t < s.lastFireAt + COOLDOWN_MS - COOLDOWN_TOL_MS) why = 'reload';",
    replace: "t < s.lastFireAt + COOLDOWN_MS) why = 'reload';" },
  { id: 'reload-pace', guard: 'the reload check: lastFireAt = max(now, lastFireAt + 5,000)', file: F, suite: 'wb_fight',
    find: 's.lastFireAt = s.lastFireAt === null ? t : Math.max(t, s.lastFireAt + COOLDOWN_MS);',
    replace: 's.lastFireAt = t;' },
  { id: 'reload-per-person', guard: 'the reload check: one reload per person per event', file: E, suite: 'wb_fight',
    find: 'if (r.ok) P.lastFireAt = r.cdUntil - COOLDOWN_MS;',
    replace: '' },

  // The identity takeover (5.6) and Review Focus 3's identity change.
  { id: 'identity-takeover', guard: 'the identity takeover', file: E, suite: 'wb_fight',
    find: '      if (P && P.A && LIVE.has(P.A.fight.state) && P.A.fight.seatOf(ident)) {' + NL + '        takeOver(ws, P, now2);',
    replace: '      if (false) {' + NL + '        takeOver(ws, P, now2);' },
  { id: 'takeover-moved', guard: 'the identity takeover: the old socket is moved off', file: E, suite: 'wb_fight',
    find: 'if (P.ws && P.ws !== ws) moveOff(P.ws, A);',
    replace: '' },
  { id: 'identity-change', guard: 'the identity takeover: a socket that changed identity leaves the old seat', file: E, suite: 'wb_fight',
    find: '      // seat to them first.' + NL + "      if (sockets.has(ws) && sockets.get(ws) !== ident) event.leave(ws, 'identity', now2);",
    replace: '      // seat to them first.' },

  // noid: a socket with neither an account nor a name reservation.
  { id: 'noid-join', guard: 'noid (join)', file: E, suite: 'wb_fight',
    find: "      if (ident == null) { notice(ws, { op: 'noid' }); return; }" + NL + '      if (!isIdentity(ident))',
    replace: '      if (!isIdentity(ident))' },
  { id: 'noid-resume', guard: 'noid (resume)', file: E, suite: 'wb_fight',
    find: "      if (op === 'resume') {" + NL + "        if (ident == null) { notice(ws, { op: 'noid' }); return; }",
    replace: "      if (op === 'resume') {" },

  { id: 'address-seats', guard: 'the seats-per-address cap', file: E, suite: 'wb_fight',
    find: '        if (n >= ADDR_SEATS_MAX) {',
    replace: '        if (false) {' },

  // The crowd (4.2): only firing players count, the floor F x top holds the
  // bar up, and the merge is called only while 3:00 or more remain.
  { id: 'n-act', guard: 'the active-player count (n_act)', file: F, suite: 'wb_fight',
    find: 'for (const s of seats.values()) if (s.connected && s.firedAt !== null && now - s.firedAt < ACTIVE_MS) n++;',
    replace: 'for (const s of seats.values()) if (s.connected) n++;' },
  { id: 'bar-floor', guard: 'the floor', file: F, suite: 'wb_fight',
    find: 'const normal = Math.max(base(crowd.nScale), ct.F * crowd.top);',
    replace: 'const normal = base(crowd.nScale);' },
  { id: 'merge-cutoff', guard: "the merge's 3:00 cutoff", file: F, suite: 'wb_fight',
    find: 'n >= MEGA_AT && clockLeftAt(t) >= MERGE_MIN_LEFT_MS) {',
    replace: 'n >= MEGA_AT) {' },

  // The developer check (5.11): a LINKED account listed in WB_DEV_IDS, every
  // frame; App Review's role runs the test boss and crowd only.
  { id: 'dev-linked', guard: 'the developer check: a linked account only', file: 'server/worldboss/dev.js', suite: 'wb_dev',
    find: "    if (!ws || typeof ws.userId !== 'string' || ws.isGuest !== false) return null;",
    replace: "    if (!ws || typeof ws.userId !== 'string') return null;" },
  { id: 'dev-forbidden', guard: 'the developer check: every command', file: 'server/worldboss/dev.js', suite: 'wb_dev',
    find: "    if (r === null || (r === 'review' && !REVIEW_COMMANDS.has(cmd))) { fail(ws, cmd, 'forbidden'); return; }",
    replace: "    if (false) { fail(ws, cmd, 'forbidden'); return; }" },
  { id: 'dev-review-scope', guard: "the developer check: App Review's commands", file: 'server/worldboss/dev.js', suite: 'wb_dev',
    find: "    if (r === null || (r === 'review' && !REVIEW_COMMANDS.has(cmd))) { fail(ws, cmd, 'forbidden'); return; }",
    replace: "    if (r === null) { fail(ws, cmd, 'forbidden'); return; }" },

  // The secret level (2.2, 5.9, 5.13): a non-developer is told the next
  // spawn's time and nothing else, in the state frame and in /health.
  { id: 'secret-level-state', guard: 'the secret level: the state frame', file: IX, suite: 'wb_dev',
    find: "    if (role === 'dev') {" + NL + '      const b = nx ? bossOfLevel(nx.level) : null;',
    replace: "    if (role !== 'review') {" + NL + '      const b = nx ? bossOfLevel(nx.level) : null;' },
  { id: 'secret-level-health', guard: 'the secret level: /health', file: IX, suite: 'wb_wire',
    find: '        level: live ? live.lv : undefined,',
    replace: '        level: nx && !live ? nx.level : live ? live.lv : undefined,' },

  // The alert claim and the spawn move (5.3): conditional updates on a null.
  { id: 'alert-claim', guard: 'the alert claim', file: P, suite: 'wb_recovery',
    find: "`${EVENTS}?id=eq.${checkId(id, 'claim')}&${field}=is.null&select=id`",
    replace: "`${EVENTS}?id=eq.${checkId(id, 'claim')}&select=id`" },
  { id: 'spawn-move-refusal', guard: 'the spawn-move refusal', file: P, suite: 'wb_recovery',
    find: '&state=eq.scheduled&alert_sent_at=is.null&select=id',
    replace: '&state=eq.scheduled&select=id' },

  // The lease (5.3, 5.10): taken by a conditional update on the lease as
  // read, lost when a refresh matches no row, and released at SIGTERM.
  { id: 'lease-take', guard: 'the lease: taken only as read', file: P, suite: 'wb_recovery',
    find: '&state=eq.live&owner_boot=${ob}&snapshot_at=${sa}&select=id',
    replace: '&state=eq.live&select=id' },
  { id: 'lease-lost', guard: 'the lease: a refresh that matches no row stops the fight', file: IX, suite: 'wb_recovery',
    find: '      else if (!h.cancelled) leaseLost(h);',
    replace: '      else if (false) leaseLost(h);' },
  { id: 'sigterm-release', guard: 'the lease: its SIGTERM release', file: IX, suite: 'wb_recovery',
    find: '        if (h && !h.over) await persist.release(h.id, boot, h.ev.snapshot(now(), { owner: boot }));',
    replace: '        if (false) await persist.release(h.id, boot, h.ev.snapshot(now(), { owner: boot }));' },
  { id: 'sigterm-release-owner', guard: 'the lease: its SIGTERM release frees owner_boot', file: P, suite: 'wb_recovery',
    find: '    const body = { owner_boot: null, snapshot_at: at() };',
    replace: '    const body = { snapshot_at: at() };' },

  { id: 'day-row-conflict', guard: 'the day-row conflict', file: P, suite: 'wb_recovery',
    find: "        'resolution=ignore-duplicates,return=minimal');" + NL + "      if (!w.ok) throw failure('ensureDays', w);",
    replace: "        'resolution=merge-duplicates,return=minimal');" + NL + "      if (!w.ok) throw failure('ensureDays', w);" },

  // R18: arrivals settle in landing order, the same millisecond by shot id.
  { id: 'arrival-order', guard: 'arrival-order settlement: by landing time', file: F, suite: 'wb_fight',
    find: 'if (e.at < at || (e.at === at && (e.id < id || (e.id === id && e.k < k)))) lo = mid + 1;',
    replace: 'if (e.id < id || (e.id === id && e.k < k)) lo = mid + 1;' },
  { id: 'arrival-same-ms', guard: 'arrival-order settlement: the same millisecond by the lower shot id', file: F, suite: 'wb_fight',
    find: 'if (e.at < at || (e.at === at && (e.id < id || (e.id === id && e.k < k)))) lo = mid + 1;',
    replace: 'if (e.at < at || (e.at === at && (e.id > id || (e.id === id && e.k > k)))) lo = mid + 1;' },

  { id: 'gen-retest', guard: 'the gen re-test', file: F, suite: 'wb_fight',
    find: '    if (moves) retest();',
    replace: '' },
  // The damage stage reaches every client (final review S-1, ruling C10-N42 (1), task S27): a stage
  // record goes out in a stage frame, so the clients fly shells against the boss the server tests.
  { id: 'stage-frame', guard: 'the stage frame: every damage stage record reaches the clients', file: F, suite: 'wb_wire',
    find: "    scriptRecord({ kind: 'stage', stage: st, at }, true, () => ({ type: 'wb', op: 'stage', stage: st, at }));",
    replace: "    scriptRecord({ kind: 'stage', stage: st, at }, true);" },

  // Backpressure and the process budget (5.12), and the frames that change
  // state, which a slow socket is still sent.
  { id: 'slow-detach', guard: 'the slow-socket detach', file: 'server/worldboss/protocol.js', suite: 'wb_protocol',
    find: '      for (const ws of [...seated]) if (reachable(ws) && buffered(ws) > DETACH_PAST) detach(ws, letGo);',
    replace: '' },
  { id: 'process-budget', guard: 'the process-wide budget', file: 'server/worldboss/protocol.js', suite: 'wb_protocol',
    find: '      if (total > hi) {',
    replace: '      if (false) {' },
  { id: 'state-frames-sent', guard: 'the always-sent state frames', file: 'server/worldboss/protocol.js', suite: 'wb_protocol',
    find: '    if (COSMETIC.has(op)) return b <= COSMETIC_SKIP;' + NL + '    return true;',
    replace: '    if (COSMETIC.has(op)) return b <= COSMETIC_SKIP;' + NL + '    return b <= COSMETIC_SKIP;' },

  // migration_missing (7.6) and the nudges filter that waits for the column
  // probe (8.1): on after the migration, never before it.
  { id: 'migration-missing', guard: 'migration_missing', file: P, suite: 'wb_recovery',
    find: "  if (answers.some((a) => a.status === 404 || a.status === 400)) return 'migration_missing';" + NL,
    replace: '' },
  { id: 'nudges-filter', guard: 'the gated nudges filter: on after the migration', file: 'server.js', suite: 'wb_push',
    find: "        + `${wbColumns === true ? '&nudges=is.true' : ''}`",
    replace: "        + ''" },
  { id: 'nudges-filter-gate', guard: 'the gated nudges filter: never before the migration', file: 'server.js', suite: 'wb_push',
    find: "        + `${wbColumns === true ? '&nudges=is.true' : ''}`",
    replace: "        + '&nudges=is.true'" },
  { id: 'pushsub-nudges-premigration', guard: 'the gated nudges filter: no row for nudges off before the migration', file: 'server.js', suite: 'wb_push',
    find: '    } else if (kinds.nudges !== true) {' + NL + '      return;' + NL + '    }',
    replace: '    }' },

  // The seat copy is the nudges' alone (8.2), and nudges off clears it.
  { id: 'seat-copy-nudges', guard: "the seat copy's kinds.nudges check", file: 'public/room-engine.js', suite: 'wb_push',
    find: '        if (nudges) {' + NL + '          if (webSub && pl2) pl2.pushSub = s;',
    replace: '        if (webSub && pl2) pl2.pushSub = s;' + NL + '        if (nudges) {' },
  { id: 'seat-copy-clear', guard: "the seat copy's kinds.nudges check: nudges off clears it", file: 'server/push-prefs.js', suite: 'wb_push',
    find: '    if (msg.nudges === false) clearSeatCopies({ ws, userId: uid });',
    replace: '' },

  { id: 'pushprefs-owner', guard: 'pushPrefs ownership', file: 'server/push-prefs.js', suite: 'wb_push',
    find: "    if (row && (!uid || row.user_id !== uid)) return error('not_found');",
    replace: '' },

  // The S29 review's fixes (ruling C10-N44): Quiet at night goes in a pushSub
  // only once the server has answered it (an ack is no answer); a pushPrefs
  // change takes its turn on the opt-ins' per-device chain, both doors; and
  // a native Nudges tap with no token says so, whatever the reason.
  { id: 'pushsub-quiet-known', guard: 'Quiet at night in a pushSub only once the server answered it', file: 'public/app.js', suite: 'wb_ui_c19',
    find: '  if (pushQuietKnown) f.quiet = P.quiet !== false;',
    replace: '  if (P.row === true) f.quiet = P.quiet !== false;',
    expect: /an ack never makes Quiet at night known|nor does a World Boss Turn on's wbPushOk/ },
  { id: 'pushprefs-chain-wired', guard: "pushPrefs on the per-device chain: server.js hands it the chain", file: 'server.js', suite: 'wb_push',
    find: 'clearSeatCopies: clearPushSeatCopies, inTurn: pushRowInTurn });',
    replace: 'clearSeatCopies: clearPushSeatCopies });',
    expect: /a Nudges off is never undone by an opt-in in flight/ },
  { id: 'pushprefs-chain-turn', guard: 'pushPrefs on the per-device chain: a change takes its turn', file: 'server/push-prefs.js', suite: 'wb_push',
    find: '    return changes ? inTurn(raw, () => readThenPatch(ws, msg, raw)) : readThenPatch(ws, msg, raw);',
    replace: '    return readThenPatch(ws, msg, raw);',
    expect: /a Nudges off is never undone by an opt-in in flight/ },
  { id: 'native-nudges-no-token', guard: 'a native Nudges tap with no token says so', file: 'public/app.js', suite: 'wb_ui_c19',
    find: "      if (!r.token) { showToast('Could not enable nudges here'); return; }",
    replace: "      if (!r.token) { if (r.failed) showToast('Could not enable nudges here'); return; }",
    expect: /a phone token that never comes says so once/ },

  // A player's shell flies through every tank (5.7): no other tank is in its
  // state, and the firer's own is a wreck.
  { id: 'allied-pass-through', guard: 'allied pass-through', file: F, suite: 'wb_fight',
    find: '      firer: sh.firer, t0: sh.t0, wells: sh.wells, onContact,' + NL + '    });',
    replace: '      firer: sh.firer, t0: sh.t0, wells: sh.wells, onContact,' + NL + '    });' + NL
      + '    for (const o of seats.values()) if (o.id !== sh.by && o.alive) st.tanks.push({ x: o.x, y: o.y, scale: 1, facing: o.facing, alive: true });' },
  // Caught by the behaviour, not only by shot-state's shape (final review
  // FR-66): the shell that falls on its own tank must pass through it.
  { id: 'firer-wreck', guard: 'the firer as a wreck', file: 'public/wb/shot-state.js', suite: 'wb_fight',
    find: 'tanks: [{ x: firer.x, y: firer.y, scale: 1, facing: firer.facing, alive: false }],',
    replace: 'tanks: [{ x: firer.x, y: firer.y, scale: 1, facing: firer.facing, alive: true }],',
    expect: /shell flies through every tank, firer included/ },

  // Damage (4.6, 4.7).
  { id: 'weak-x2', guard: 'weak x2', file: F, suite: 'wb_fight',
    find: 'if (direct) raw = tenth(q.blast.dmg * (c.weak ? WEAK_MUL : 1));',
    replace: 'if (direct) raw = tenth(q.blast.dmg);' },
  { id: 'volley-distinct', guard: "the volley's distinct count", file: 'server/worldboss/score.js', suite: 'wb_fight',
    find: '      if (players.size < VOLLEY_MIN) return null;',
    replace: '      if (recent.length < VOLLEY_MIN) return null;' },
  { id: 'share-bar-units', guard: 'share in bar units', file: F, suite: 'wb_fight',
    find: '    const part = barPart(taken, boss.max);',
    replace: '    const part = taken;' },

  // Quiet at night (8.5): 22:00 to 07:59 on the device's own clock, on by
  // default; and each alert's expiry (8.4).
  { id: 'quiet-check', guard: 'quiet hours: the Quiet at night check', file: 'server/worldboss/alerts.js', suite: 'wb_alerts',
    find: '        if (job.quiet && quietNow(row, now())) { stats.quiet++; continue; }',
    replace: '        if (false) { stats.quiet++; continue; }' },
  { id: 'quiet-hours', guard: 'quiet hours: 07:00-07:59 is still night', file: 'server/worldboss/alerts.js', suite: 'wb_alerts',
    find: '  return h >= QUIET_FROM || h < QUIET_UNTIL;',
    replace: '  return h >= QUIET_FROM || h < QUIET_UNTIL - 1;' },
  { id: 'quiet-default', guard: 'quiet hours: on unless the row says false', file: 'server/worldboss/alerts.js', suite: 'wb_alerts',
    find: '  if (row && row.quiet === false) return false;',
    replace: '  if (row && row.quiet !== true) return false;' },
  { id: 'tz-lookup', guard: 'quiet hours: the time-zone lookup', file: 'server/worldboss/alerts.js', suite: 'wb_alerts',
    find: "f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });",
    replace: "f = new Intl.DateTimeFormat('en-GB', { timeZone: HOME_TZ, hour: '2-digit', hourCycle: 'h23' });" },
  { id: 'expiry', guard: 'the expiry', file: 'server/worldboss/alerts.js', suite: 'wb_alerts',
    find: 'const ttlOf = (ms, max) => Math.max(1, Math.min(max, Math.floor(ms / 1000)));',
    replace: 'const ttlOf = (ms, max) => max;' },
  { id: 'expiry-transport', guard: 'the expiry: carried by every transport', file: 'server.js', suite: 'wb_push',
    find: '    const secs = Number.isFinite(ttl) ? Math.max(0, Math.floor(ttl)) : undefined;',
    replace: '    const secs = undefined;' },

  // The simulateShot defaults (5.7): each World Boss option, absent, is what
  // the function did before it, so no other mode moves. One mutation per
  // option (final review FR-67): gravityMul, wells, bounds.w, bounds.h and
  // intercept, the four things spec 5.7 adds (bounds has two). Each default
  // is set to a value the World Boss itself could pass (its world's height, a
  // well, an interceptor that lets every shell fly on), except bounds.w,
  // whose default is taken out: the World Boss world's 49,800 moves no shot
  // of the golden record, whose Air Strikes never clamp near the edge, so only
  // a lost default shows there.
  { id: 'simulate-shot-defaults', guard: 'the simulateShot defaults: gravityMul', file: 'public/game-core.js', suite: 'game_core_wb',
    find: 'const wbGrav = Number.isFinite(state.gravityMul) ? state.gravityMul : 1;',
    replace: 'const wbGrav = Number.isFinite(state.gravityMul) ? state.gravityMul : 1.001;' },
  { id: 'simulate-shot-default-wells', guard: 'the simulateShot defaults: wells', file: 'public/game-core.js', suite: 'game_core_wb',
    find: 'const wbWells = state.wells && state.wells.length ? state.wells : null;',
    replace: 'const wbWells = state.wells && state.wells.length ? state.wells : [{ x: WORLD_W / 2, y: 0, g: 1800, r: 1e9 }];' },
  { id: 'simulate-shot-default-bounds-w', guard: 'the simulateShot defaults: bounds.w', file: 'public/game-core.js', suite: 'game_core_wb',
    find: 'const wbW = state.bounds && Number.isFinite(state.bounds.w) ? state.bounds.w : WORLD_W;',
    replace: 'const wbW = state.bounds && Number.isFinite(state.bounds.w) ? state.bounds.w : undefined;' },
  { id: 'simulate-shot-default-bounds-h', guard: 'the simulateShot defaults: bounds.h', file: 'public/game-core.js', suite: 'game_core_wb',
    find: 'const wbH = state.bounds && Number.isFinite(state.bounds.h) ? state.bounds.h : WORLD_H;',
    replace: 'const wbH = state.bounds && Number.isFinite(state.bounds.h) ? state.bounds.h : 5520;' },
  { id: 'simulate-shot-default-intercept', guard: 'the simulateShot defaults: intercept', file: 'public/game-core.js', suite: 'game_core_wb',
    find: "const intercept = typeof state.intercept === 'function' ? state.intercept : null;",
    replace: "const intercept = typeof state.intercept === 'function' ? state.intercept : () => null;" },

  { id: 'last-event-id', guard: 'the last_event_id guard', file: 'server/worldboss/score.js', suite: 'wb_recovery',
    find: '    if (last >= eventId) return null;',
    replace: '' },

  // 23503 (7.2): a row whose holder is gone is dropped, the rest written.
  { id: 'fk-results-accounts', guard: 'the 23503 handling: results, accounts', file: P, suite: 'wb_recovery',
    find: "      else if (r.code === FK || rowFault(r)) await oneByOne('user_id', acc, out);",
    replace: "      else if (rowFault(r)) await oneByOne('user_id', acc, out);" },
  { id: 'fk-results-reservations', guard: 'the 23503 handling: results, reservations', file: P, suite: 'wb_recovery',
    find: '      else if (r.code === FK) await resolveReservations(res, acc, out);' + NL,
    replace: '' },
  { id: 'fk-records', guard: 'the 23503 handling: records', file: P, suite: 'wb_recovery',
    find: '          else if (one.code === FK) out.dropped++;' + NL,
    replace: '' },

  // The guest move (7.4): server/reservations.js tells onDeviceAccount in
  // every branch that answers a claim for a device's row.
  { id: 'guest-move-moved', guard: 'the guest-move hook: the row moved to the account', file: 'server/reservations.js', suite: 'wb_recovery',
    find: '      if (!row && dev) row = (await store.moveReservation(dev.id, userId, linked, now())) || (await store.reservationByUser(userId));' + NL
      + '      if (dev) deviceAccount(dev.id, userId);',
    replace: '      if (!row && dev) row = (await store.moveReservation(dev.id, userId, linked, now())) || (await store.reservationByUser(userId));' + NL
      + '      else if (dev) deviceAccount(dev.id, userId);' },
  { id: 'guest-move-own-row', guard: 'the guest-move hook: the account has a row of its own', file: 'server/reservations.js', suite: 'wb_recovery',
    find: '      row = await store.reservationByUser(userId);' + NL
      + '      if (!row && dev) row = (await store.moveReservation(dev.id, userId, linked, now())) || (await store.reservationByUser(userId));' + NL
      + '      if (dev) deviceAccount(dev.id, userId);',
    replace: '      row = await store.reservationByUser(userId);' + NL
      + '      const had = !!row;' + NL
      + '      if (!row && dev) row = (await store.moveReservation(dev.id, userId, linked, now())) || (await store.reservationByUser(userId));' + NL
      + '      if (dev && !had) deviceAccount(dev.id, userId);' },
  { id: 'guest-move-chosen', guard: 'the guest-move hook: a linked account with a chosen callsign', file: 'server/reservations.js', suite: 'wb_recovery',
    find: '      if (dev) deviceAccount(dev.id, userId);' + NL + '      await release(userId).catch(() => {});',
    replace: '      await release(userId).catch(() => {});' },

  // The carry key (7.4): 10 minutes, and used once.
  { id: 'carry-expiry', guard: "the carry key's expiry", file: P, suite: 'wb_recovery',
    find: '    if (from === to || until === null || !(until > now())) return false;',
    replace: '    if (from === to || until === null) return false;' },
  { id: 'carry-single-use', guard: "the carry key's single use: the move takes the key with it", file: P, suite: 'wb_recovery',
    find: '{ user_id: to, reservation_id: null, carry_hash: null, carry_until: null, updated_at: at() }',
    replace: '{ user_id: to, reservation_id: null, updated_at: at() }' },
  { id: 'carry-read-once', guard: "the carry key's single use: a hello's key is read once", file: IX, suite: 'wb_recovery',
    find: '    const key = ws.wbCarry;' + NL + '    ws.wbCarry = null;' + NL,
    replace: '    const key = ws.wbCarry;' + NL },

  // No squad code in any frame (5.9): a squad is a small number per arena,
  // and the live info is exactly its seven fields.
  { id: 'no-squad-code-join', guard: 'no squad code in frames: the join frame', file: F, suite: 'wb_protocol',
    find: 's.x, s.facing, s.sq] }, null);',
    replace: 's.x, s.facing, s.squad] }, null);' },
  { id: 'no-squad-code-state', guard: 'no squad code in frames: the state frame', file: 'server/worldboss/protocol.js', suite: 'wb_protocol',
    find: '  return { lv, boss, arena, mega, ends, players, full };',
    replace: '  return { ...info };' },

  // House rules 26 and 28 (27 is Plan R's R4). Each is checked against its
  // own FAIL line, since the rules file holds 29 of them.
  { id: 'rule26-rls', guard: 'rule 26: RLS on every World Boss table', file: 'supabase/migrations/20261023004150_build10_world_boss.sql', suite: 'house_rules',
    find: 'alter table public.world_boss_records enable row level security;',
    replace: 'alter table public.world_boss_records disable row level security;',
    expect: /section 26\./ },
  { id: 'rule26-public-call', guard: 'rule 26: no client call to a world_boss_ table', file: 'public/cloud.js', suite: 'house_rules',
    find: "        await rest('/profiles?on_conflict=id', {",
    replace: "        await rest('/world_boss_records?select=*');" + NL + "        await rest('/profiles?on_conflict=id', {",
    expect: /section 26\./ },
  { id: 'rule28-health', guard: 'rule 28: /health sets level only while live', file: IX, suite: 'house_rules',
    find: '        level: live ? live.lv : undefined,',
    replace: '        level: nx && !live ? nx.level : live ? live.lv : undefined,',
    expect: /level could reach a player before spawn/ },
  { id: 'rule28-state', guard: "rule 28: the state frame's live part only through `live ? liveFields(live)`", file: 'server/worldboss/protocol.js', suite: 'house_rules',
    find: '    live: live ? liveFields(live) : null,',
    replace: '    live: liveFields(live || {}),',
    expect: /level could reach a player before spawn/ },

  // From revision 3 (5.5, 3.0).
  { id: 'side-cap', guard: 'the 25-a-side lane cap', file: 'server/worldboss/lanes.js', suite: 'wb_fight',
    find: '    if (load[squadSide] < SIDE_CAP) return squadSide;',
    replace: '    return squadSide;' },
  { id: 'reach-substitute', guard: "the reach rule's substitution", file: 'server/worldboss/attacks.js', suite: 'wb_fight',
    find: 'const near = tanks.filter((tk) => inFrame(tk.x));',
    replace: 'const near = tanks;' },
  { id: 'overflow-fresh-boss', guard: "the overflow arena's fresh boss", file: E, suite: 'wb_fight',
    find: '    A.fight = createFight({ level, idx, seed: aSeed, openAt: at, tuning, script, volumes, out: (frame, to) => route(A, frame, to), test, ev });',
    replace: '    A.fight = arenas.length ? arenas[0].fight : createFight({ level, idx, seed: aSeed, openAt: at, tuning, script, volumes, out: (frame, to) => route(A, frame, to), test, ev });' },
  { id: 'overflow-own-seed', guard: "the overflow arena's fresh boss: its own seed", file: E, suite: 'wb_fight',
    find: 'const aSeed = idx === 1 ? seed : rng.fork(`arena ${idx}`).int(2147483647);',
    replace: 'const aSeed = seed;' },
  { id: 'overflow-own-clock', guard: "the overflow arena's own clock", file: E, suite: 'wb_fight',
    find: 'createFight({ level, idx, seed: aSeed, openAt: at, tuning,',
    replace: 'createFight({ level, idx, seed: aSeed, openAt: arenas.length ? arenas[0].openAt : at, tuning,' },
  { id: 'new-arena-window', guard: 'the 10-minute window for new arenas', file: E, suite: 'wb_fight',
    find: 'const mayOpen = (now2) => !test && arenas.length < ARENAS_MAX && now2 < windowEndsAt();',
    replace: 'const mayOpen = (now2) => !test && arenas.length < ARENAS_MAX;' },
  { id: 'new-arena-window-edge', guard: 'the 10-minute window for new arenas: closed at spawn + 600,000 ms', file: E, suite: 'wb_fight',
    find: 'const mayOpen = (now2) => !test && arenas.length < ARENAS_MAX && now2 < windowEndsAt();',
    replace: 'const mayOpen = (now2) => !test && arenas.length < ARENAS_MAX && now2 <= windowEndsAt();' },

  // The final review's fix round (S28: S-2, S-3, S-4).
  { id: 'off-sweep', guard: 'the retention sweep under WORLD_BOSS=off (7.5)', file: IX, suite: 'wb_recovery',
    find: "      if (mode === 'off' && typeof deps.rest === 'function') {",
    replace: "      if (false) {" },
  { id: 'stale-live-row', guard: 'a live row past its window is ended, never resumed', file: IX, suite: 'wb_recovery',
    find: '    if (pastWindow(row, t)) { endStale(row, now()); return; }',
    replace: '    if (false) { endStale(row, now()); return; }' },
  { id: 'sweep-before-poll', guard: 'the boot sweep is awaited before the first poll', file: IX, suite: 'wb_recovery',
    find: '    await sweep();' + NL + '    if (testSpawnAt !== null) await forceTestSpawn();',
    replace: '    sweep();' + NL + '    if (testSpawnAt !== null) await forceTestSpawn();' },
  { id: 'spawn-deferred', guard: 'a spawn during another event waits, never dropped', file: IX, suite: 'wb_recovery',
    find: '    if (held || recovering) { deferredSpawn = { row, at }; return; }',
    replace: '    if (held || recovering) return;' },
  { id: 'socket-budgets', guard: 'the per-socket budgets for join/resume, record and carry', file: IX, suite: 'wb_recovery',
    find: '    if (s.tokens < 1) return false;' + NL + '    s.tokens -= 1;',
    replace: '    s.tokens -= 1;' },

  // The final review's fix round (S30: R-5): each test-only switch honoured
  // only against a database on 127.0.0.1 or localhost.
  { id: 'test-spawn-host', guard: 'WB_TEST_SPAWN_AT only against a database on this machine', file: IX, suite: 'wb_load_guards',
    find: "const testSpawnAt = (env.SB_HOST === '127.0.0.1' || env.SB_HOST === 'localhost') && ",
    replace: 'const testSpawnAt = ' },
  { id: 'test-arena-mem-host', guard: 'WB_TEST_ARENA_MEM_MIB only against a database on this machine', file: 'server.js', suite: 'wb_load_guards',
    find: "if ((sbHost === '127.0.0.1' || sbHost === 'localhost') && process.env.WB_TEST_ARENA_MEM_MIB) {",
    replace: 'if (process.env.WB_TEST_ARENA_MEM_MIB) {' },

  // The final review's fix round (S31: R-2): the tuning harness hands the
  // fight no event, so its fights never build results for one. Caught by
  // wb_sim's own check, not only by the fight's validation of a bad event.
  { id: 'sim-no-event', guard: "the tuning harness's ev: null", file: 'tools/worldboss/sim-worker.mjs', suite: 'wb_sim',
    find: 'test: false, ev: null, from: null,',
    replace: 'test: false, ev: { id: 1 }, from: null,',
    expect: /the fight code the harness runs is the server's/ },
];

// ---- Helpers ---------------------------------------------------------------------------
const git = (args, opts = {}) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const say = (line) => process.stdout.write(`${line}\n`);
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
// Occurrences of `find` in `text`, overlapping ones counted.
function count(text, find) {
  let n = 0;
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + 1)) n++;
  return n;
}

function parseArgs(argv) {
  const o = { only: [], list: false, check: false, logs: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') {
      if (!argv[i + 1]) throw new Error('--only needs an id');
      o.only.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (a === '--list') o.list = true;
    else if (a === '--check') o.check = true;
    else if (a === '--logs') {
      if (!argv[i + 1]) throw new Error('--logs needs a directory');
      o.logs = path.resolve(argv[++i]);
    } else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

// The list's own faults: a duplicate id, a suite this file cannot run, a file
// outside the repository, a mutation that changes nothing.
function checkList() {
  const bad = [];
  const ids = new Set();
  for (const m of MUTATIONS) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id)) bad.push(`${m.id}: an id is lower-case words joined by hyphens`);
    if (ids.has(m.id)) bad.push(`${m.id}: listed twice`);
    ids.add(m.id);
    if (!SUITES[m.suite]) bad.push(`${m.id}: no suite ${m.suite}`);
    if (typeof m.find !== 'string' || !m.find || typeof m.replace !== 'string' || m.find === m.replace) bad.push(`${m.id}: find is non-empty and replace differs from it`);
    if (path.isAbsolute(m.file) || m.file.split('/').includes('..')) bad.push(`${m.id}: file is a path inside the repository`);
  }
  return bad;
}

// ---- The run ---------------------------------------------------------------------------
const opts = (() => {
  try { return parseArgs(process.argv.slice(2)); } catch (e) { say(`FI error: ${e.message}`); process.exit(2); }
})();
const listFaults = checkList();
if (listFaults.length) {
  for (const b of listFaults) say(`FI list fault: ${b}`);
  process.exit(2);
}
if (opts.list) {
  for (const m of MUTATIONS) say(`${m.id.padEnd(30)} ${m.suite.padEnd(13)} ${m.guard}`);
  process.exit(0);
}
const unknown = opts.only.filter((id) => !MUTATIONS.some((m) => m.id === id));
if (unknown.length) {
  say(`FI error: no mutation ${unknown.join(', ')} (--list names them)`);
  process.exit(2);
}
const chosen = opts.only.length ? MUTATIONS.filter((m) => opts.only.includes(m.id)) : MUTATIONS;

// What every copy is made of: the commit this run started at, and the
// checkout's tracked files that differ from it, read now, so a commit or an
// edit made while the sweep runs never changes what it tests.
const BASE = git(['rev-parse', 'HEAD']).trim();
const dirty = git(['diff', '--name-only', '-z', 'HEAD']).split('\0').filter(Boolean);
const overlay = new Map();     // repository path -> Buffer, or null when deleted
for (const rel of dirty) {
  const abs = path.join(ROOT, rel);
  overlay.set(rel, fs.existsSync(abs) ? fs.readFileSync(abs) : null);
}
// A file as the copies will have it.
function contentOf(rel) {
  if (overlay.has(rel)) return overlay.get(rel) === null ? null : overlay.get(rel).toString('utf8');
  try { return git(['show', `${BASE}:${rel}`], { maxBuffer: 64 << 20 }); } catch { return null; }
}

// Every anchor is checked before anything runs.
const anchorFaults = [];
for (const m of chosen) {
  const text = contentOf(m.file);
  if (text === null) { anchorFaults.push(`FI ${m.id}: ANCHOR ${m.file} does not exist at ${BASE.slice(0, 7)}`); continue; }
  const n = count(text, m.find);
  if (n !== 1) anchorFaults.push(`FI ${m.id}: ANCHOR found ${n} times in ${m.file}; it must be found exactly once`);
}
if (anchorFaults.length) {
  for (const line of anchorFaults) say(line);
  process.exit(2);
}
if (opts.check) {
  say(`FI check: ${chosen.length} anchors, each found exactly once at ${BASE.slice(0, 7)}${overlay.size ? ` with ${overlay.size} changed file(s) of the checkout` : ''}`);
  process.exit(0);
}
const NODE_MODULES = path.join(ROOT, 'node_modules');
if (!fs.existsSync(NODE_MODULES)) {
  say('FI error: the checkout has no node_modules to link into the copies (npm install first)');
  process.exit(2);
}

const RUN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-wb-fi-'));
const RUN_NAME = path.basename(RUN_DIR);
if (opts.logs) fs.mkdirSync(opts.logs, { recursive: true });
let treeSeq = 0;
let liveTree = null;
let liveChild = null;

function makeTree() {
  const dir = path.join(RUN_DIR, `${RUN_NAME}-${++treeSeq}`);
  git(['worktree', 'add', '--detach', dir, BASE]);
  liveTree = dir;
  for (const [rel, buf] of overlay) {
    const abs = path.join(dir, rel);
    if (buf === null) fs.rmSync(abs, { force: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    }
  }
  fs.symlinkSync(NODE_MODULES, path.join(dir, 'node_modules'), 'dir');
  return dir;
}
function dropTree(dir) {
  if (!dir) return;
  try { git(['worktree', 'remove', '--force', dir]); } catch (e) {
    say(`FI warning: git worktree remove ${dir} failed (${String(e.message).split('\n')[0]}); the directory is deleted, and git worktree prune clears its record`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (liveTree === dir) liveTree = null;
}
function cleanUp() {
  if (liveChild) { try { process.kill(-liveChild.pid, 'SIGKILL'); } catch {} }
  dropTree(liveTree);
  fs.rmSync(RUN_DIR, { recursive: true, force: true });
}
// Stopped by a signal, the sweep cleans up and exits as a shell reports a
// process the signal ended: 128 plus its number, so 130 for SIGINT, 143 for
// SIGTERM and 129 for SIGHUP (final review FR-68).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => { say(`FI stopped by ${sig}`); cleanUp(); process.exit(128 + os.constants.signals[sig]); });
}

// One suite in one copy: its exit, its output (both streams, in order) and
// whether it ran past the limit. A suite that cannot be started at all (the
// child's 'error' event) is the sweep's own fault, never a verdict: the run
// rejects, and the caller cleans up and exits 2 (final review FR-69).
function runSuite(dir, suite, limitMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    let out = '';
    const child = spawn(process.execPath, SUITES[suite], { cwd: dir, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    liveChild = child;
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, limitMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
      liveChild = null;
      reject(new Error(`the sweep could not run ${suite} (${SUITES[suite].join(' ')}): ${e && e.message ? e.message : e}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      liveChild = null;
      // The suite's own children (a server it spawned) go with it.
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      resolve({ code: code === null ? -1 : code, signal, out, timedOut, limitMs, ms: Date.now() - t0 });
    });
  });
}
function keepLog(name, r) {
  if (!opts.logs) return;
  fs.writeFileSync(path.join(opts.logs, `${name}.log`), `exit ${r.code}${r.signal ? ` (${r.signal})` : ''}${r.timedOut ? ' (stopped at the limit)' : ''}, ${secs(r.ms)}\n${r.out}`);
}

const LOAD_FAULT = /ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)|\bENOENT\b|SyntaxError/;
function verdict(r, m) {
  if (r.timedOut) return { caught: false, why: `the suite ran past ${secs(r.limitMs)} and was stopped` };
  // A suite ended by a signal did not finish, whatever it printed first: a
  // check that failed on the way says nothing of the cases it never reached.
  if (r.signal) return { caught: false, why: `the suite was ended by ${r.signal} before it finished` };
  if (r.code === 0) return { caught: false, why: 'the suite passed with the guard taken out' };
  if (r.code === 3) return { caught: false, why: 'the suite skipped (exit 3)' };
  const load = r.out.match(LOAD_FAULT);
  if (load) return { caught: false, why: `the suite failed to load or missed a file (${load[0]}), which is no check failing` };
  const fails = r.out.split('\n').map((l) => l.trim()).filter((l) => /^FAIL\b/.test(l) && !/\btimed out\b/.test(l));
  if (!fails.length) return { caught: false, why: `exit ${r.code} with no FAIL line naming a check` };
  if (m.expect && !fails.some((l) => m.expect.test(l))) return { caught: false, why: `no FAIL line matches ${m.expect} (the first was: ${fails[0].slice(0, 160)})` };
  // The checks that failed, the expected one first, so the log shows which
  // case saw the guard go: at most four, and how many more.
  const named = m.expect ? [fails.find((l) => m.expect.test(l)), ...fails.filter((l) => !m.expect.test(l))] : fails;
  const checks = named.slice(0, 4).map((l) => l.slice(0, 200));
  if (named.length > 4) checks.push(`... and ${named.length - 4} more`);
  return { caught: true, checks };
}
const tail = (out, n) => out.trimEnd().split('\n').slice(-n).map((l) => `      ${l}`).join('\n');

const started = Date.now();
say(`FI run ${RUN_NAME}: ${chosen.length} mutation(s) at ${BASE.slice(0, 7)}${overlay.size ? `, with the checkout's changes to ${[...overlay.keys()].join(', ')}` : ''}`);
let caught = 0, missed = 0;
try {
  const baseline = new Map();    // suite -> {passed, ms}
  for (const m of chosen) {
    if (!baseline.has(m.suite)) {
      const dir = makeTree();
      const r = await runSuite(dir, m.suite, RUN_LIMIT_MS);
      dropTree(dir);
      keepLog(`baseline-${m.suite}`, r);
      const passed = r.code === 0 && !r.signal && !r.timedOut;
      baseline.set(m.suite, { passed, ms: r.ms });
      say(`FI baseline ${m.suite}: ${passed ? 'PASS' : 'FAILED'} (${secs(r.ms)})`);
      if (!passed) say(tail(r.out, 14));
    }
    if (!baseline.get(m.suite).passed) {
      missed++;
      say(`FI ${m.id}: MISSED`);
      say(`    why: ${m.suite} does not pass unmutated in the copy, so nothing it says about this guard counts`);
      continue;
    }
    const dir = makeTree();
    const abs = path.join(dir, m.file);
    const text = fs.readFileSync(abs, 'utf8');
    if (count(text, m.find) !== 1) throw new Error(`${m.id}: the anchor is not found exactly once in the copy of ${m.file}`);
    fs.writeFileSync(abs, text.replace(m.find, () => m.replace));
    const r = await runSuite(dir, m.suite, limitAfter(baseline.get(m.suite).ms));
    dropTree(dir);
    keepLog(m.id, r);
    const v = verdict(r, m);
    if (v.caught) {
      caught++;
      say(`FI ${m.id}: CAUGHT by ${m.suite}`);
      for (const c of v.checks) say(`    ${c}`);
      say(`    (${secs(r.ms)})`);
    } else {
      missed++;
      say(`FI ${m.id}: MISSED`);
      say(`    why: ${v.why} (${m.suite}, ${secs(r.ms)})`);
      say(tail(r.out, 10));
    }
  }
} catch (e) {
  say(`FI error: ${e && e.stack ? e.stack : e}`);
  cleanUp();
  process.exit(2);
}
cleanUp();
say(`FI done: ${caught} caught, ${missed} missed, ${chosen.length} in all (${secs(Date.now() - started)})`);
process.exit(missed ? 1 : 0);
