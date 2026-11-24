// THE WORLD BOSS, WIRED (Plan S task S23; spec 5.2, 5.3, 5.6, 5.8, 5.9, 5.12,
// 5.13, 9.6). Self-hosted: every server here is the REAL server.js, spawned
// by this file on a free port against test/fixtures/wb-mock-db.mjs (a mock
// Supabase on this machine; house rule 25: no suite reaches the live
// database). Never aim it at a deployment.
//
// The server cases (ten):
//   - an old client (no caps) is never sent a wb frame;
//   - a token-less wb1 hello is sent the state at once;
//   - WORLD_BOSS=off: the state says on false, no schedule, no alerts;
//   - before the build 10 migration: migration_missing, twice;
//   - /health's fields, the level only while live, nextSpawnAt ISO;
//   - a socket that creates a room leaves its arena;
//   - Report and Block from a score card's handle, for an account and for
//     a player with no account;
//   - a squad member in a fight is not ready, and is once they leave it;
//   - the room cap lowered while an event is live and restored after;
//   - SIGTERM writes the final snapshot and lets the lease go within 1.5 s.
// The in-process cases, on the real boss script and hit volumes, for the
// rulings that name S23: the guard on the boss's geometry, in the fight and
// in a bot (C10-N3, C10-N13 section 6 S23 (2)); a blast under a sinking
// Cratermaw (C10-N13 S23 (3)); a bot that holds its fire while Cratermaw is
// burrowed (ruling C10-N36, task S24b); the bosses whose weak spot is never
// exposed, which bots.js's ALWAYS_OPEN names (ruling C10-N37, task S24d);
// the pose generation a client rebuilds after a size step (RL-7); a real
// damage stage in the bots' copy of the boss (C10-N16 (2), C10-N18 (5));
// the damage stage on every client: a shell in flight across a stage, and a
// joiner's, a resumer's and a reconnecting player's, flown as the server
// flies it (final review S-1, ruling C10-N42 (1), task S27); MOVES for all
// five bosses (C9-F10); and a tracking attack's lock record in a joiner's
// snap (C9-F7).
//
// "Join now" from a match is test/solo_hold.mjs (10) and (11), on the engine;
// the reserved boss names are test/display_name.mjs (8b).
import { spawn } from 'node:child_process';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';
import { makeSuite, makeClock } from './wb/kit.mjs';
import { startWbMockDb } from './fixtures/wb-mock-db.mjs';
import { brisbaneDay } from '../server/worldboss/schedule.js';
import { createFight } from '../server/worldboss/fight.js';
import { createBot, ALWAYS_OPEN } from '../server/worldboss/bots.js';
import { makeRng } from '../server/worldboss/rng.js';
import { solveAim } from '../server/worldboss/aim.js';
import { snapFrame } from '../server/worldboss/protocol.js';
import { WEAPONS, BOSSES as BOSS_AI } from '../server/worldboss/bosses.js';
import * as SCRIPT from '../public/wb/boss-script.js';
import { HIT } from '../public/wb/hit-volumes.js';
import { bossCirclesAt, hitBoss, shotState } from '../public/wb/shot-state.js';
import { simulateShot, surfaceAt } from '../public/game-core.js';
import { splashToCircles } from '../server/worldboss/score.js';
import { gravityMul, baseTerrain } from '../public/wb/arena-ground.js';
import { BOSSES, WB_FX, WB_FW, WB_H, DRIVE_TICK_MS, PLAYBACK_HZ, COOLDOWN_MS } from '../public/wb/wb-const.js';
import { createFight as clientFight, applyFrame } from '../public/wb/wb-state.js';
import { createShells } from '../public/wb/wb-shells.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TUNING = JSON.parse(readFileSync(path.join(ROOT, 'server', 'worldboss', 'tuning.json'), 'utf8'));
// The room cap case (5.12): an arena costs ceil(arenaMemMiB / roomMemMiB)
// rooms, both live memory from one load-test run (ruling C10-N42). W1's
// WB_TEST_ARENA_MEM_MIB stands in for the arena memory with sixty rooms'
// worth of tuning.json's own roomMemMiB (to 0.1 MiB), so its one arena
// lowers the cap well clear of the 100-room floor.
const ROOM_MEM = TUNING.roomMemMiB;
const ROOM_MEASURED = Number.isFinite(ROOM_MEM) && ROOM_MEM > 0;
const CAP_MEM = ROOM_MEASURED ? Math.round(ROOM_MEM * 600) / 10 : 140;
const CAP_PER = ROOM_MEASURED ? Math.ceil(CAP_MEM / ROOM_MEM) : 0;
const t = makeSuite('wb_wire');
const { ok, eq } = t;

// ---- small tools ----------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
async function until(test, ms, every = 50) {
  const t0 = Date.now();
  for (;;) {
    const v = await test();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(every);
  }
}
// Synthetic ids only (rule 27): the developer (WB_DEV_IDS) and two players.
const ID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const DEV = ID(1), A2 = ID(2), A3 = ID(3);
const USERS = {
  'tok-dev': { id: DEV, isGuest: false },
  'tok-a2': { id: A2, isGuest: false },
  'tok-a3': { id: A3, isGuest: false },
};
const RACK = ['mortar', 'cluster', 'napalm'];
const FIVE = ['mortar', 'cluster', 'napalm', 'airstrike', 'volley'];

// ---- the servers ----------------------------------------------------------------------------
const children = [];
process.on('exit', () => { for (const c of children) { try { c.kill('SIGKILL'); } catch {} } });
setTimeout(() => { console.log('  FAIL — wb_wire timed out'); process.exit(1); }, 240000).unref();

// One world: a mock Supabase, today's event seeded to spawn `spawnIn` ms from
// now when asked, and the real server.js against it.
async function world({ env = {}, migrated = true, spawnIn = null, level = 1 } = {}) {
  const db = await startWbMockDb({ users: USERS, migrated });
  let spawnAt = null;
  if (spawnIn !== null) {
    spawnAt = Date.now() + spawnIn;
    const r = await db.fake.rest('POST', '/world_boss_events', { day: brisbaneDay(spawnAt), spawn_at: new Date(spawnAt).toISOString(), level }, 'return=representation');
    if (r.status !== 201) throw new Error(`seeding the event: ${r.status} ${JSON.stringify(r.data)}`);
  }
  const port = await freePort();
  const base = { ...process.env };
  // The World Boss's switches and the room caps are this file's to set.
  for (const k of Object.keys(base)) if (/^(WORLD_BOSS|WB_|MAX_ROOMS$|MAX_HELD_ROOMS$)/.test(k)) delete base[k];
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...base, PORT: String(port),
      SUPABASE_URL: db.url, SUPABASE_PUBLISHABLE_KEY: 'pk_test', SUPABASE_SECRET_KEY: 'sk_test',
      WB_DEV_IDS: DEV, ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal, at: Date.now() })));
  const up = await until(() => /running at/.test(log), 15000);
  if (!up) throw new Error(`server.js did not come up: ${log.slice(-800)}`);
  const health = async () => { try { return await (await fetch(`http://127.0.0.1:${port}/health`)).json(); } catch { return null; } };
  return { db, port, child, spawnAt, exited, health, log: () => log };
}

// One socket, every frame it is sent kept in order.
async function client(W) {
  const ws = new WebSocket(`ws://127.0.0.1:${W.port}/ws`);
  const c = {
    ws, frames: [],
    send: (o) => ws.send(JSON.stringify(o)),
    wb: () => c.frames.filter((f) => f.type === 'wb'),
    async wait(pred, ms = 8000) { return until(() => c.frames.find(pred) || null, ms); },
  };
  ws.on('message', (d) => { try { c.frames.push(JSON.parse(d)); } catch {} });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  return c;
}
// A player with no account: a hello with no token, then the name claim that
// gives them a reservation, which is who they are in the fight (5.6).
async function guest(W, name) {
  const c = await client(W);
  c.send({ type: 'hello', caps: ['wb1'] });
  c.send({ type: 'name', name });
  const r = await c.wait((f) => f.type === 'name');
  if (!r || r.ok !== true) throw new Error(`the name claim for ${name}: ${JSON.stringify(r)}`);
  return c;
}
async function account(W, token) {
  const c = await client(W);
  c.send({ type: 'hello', caps: ['wb1'], token });
  return c;
}
async function joinFight(c) {
  c.send({ type: 'wb', op: 'join', rack: RACK, skin: 'olive' });
  const snap = await c.wait((f) => f.type === 'wb' && f.op === 'snap', 8000);
  if (!snap) throw new Error(`no snap after the join: ${JSON.stringify(c.wb().slice(-3))}`);
  return snap;
}
async function devAsk(c, cmd, extra = {}) {
  const n = c.frames.length;
  c.send({ type: 'wb', op: 'dev', cmd, ...extra });
  return until(() => c.frames.slice(n).find((f) => f.type === 'wb' && f.op === 'dev' && f.cmd === cmd) || null, 5000);
}

// Every world boots at once, before the first case: the live ones each wait
// for a spawn a few seconds after their boot.
const ready = (async () => {
  const [W1, W2, W3, W4] = await Promise.all([
    world({ spawnIn: 9000, env: { WB_TEST_ARENA_MEM_MIB: String(CAP_MEM) } }),
    world({ env: { WORLD_BOSS: 'off' } }),
    world({ migrated: false }),
    world({ spawnIn: 9000 }),
  ]);
  // The old client says hello as every build before 10 did: no caps.
  const old = await client(W1);
  old.send({ type: 'hello' });
  return { W1, W2, W3, W4, old };
})();
const live = async (W) => until(async () => { const h = await W.health(); return h && h.worldBoss && h.worldBoss.state === 'live' ? h : null; }, 25000, 200);

// ---- the server cases --------------------------------------------------------------------------
t.case('state after a token-less hello', async () => {
  const { W1 } = await ready;
  const c = await client(W1);
  c.send({ type: 'hello', caps: ['wb1'] });
  const s = await c.wait((f) => f.type === 'wb');
  ok(s && s.op === 'state', `the first wb frame is the state, sent at once: ${JSON.stringify(s)}`);
  if (s) eq([s.on, s.live], [true, null], 'on, nothing live yet');
  ok(s && Number.isFinite(s.now) && !('dev' in s), 'with the server\'s time, and no developer field for a guest');
  // A hello in the first moments after a boot can come before the boot's
  // read of the schedule: its state says next null, and the broadcast that
  // follows the read tells it the spawn (index.js start).
  const nx = await c.wait((f) => f.type === 'wb' && f.op === 'state' && f.next !== null, 8000);
  eq(nx && [nx.on, nx.next, nx.live], [true, W1.spawnAt, null], 'the next spawn, in server ms');
  ok(c.wb().every((f) => f.op === 'state'), 'and nothing but the state before the spawn');
  c.ws.close();
});

t.case('/health fields; level only while live; nextSpawnAt ISO', async () => {
  const { W1 } = await ready;
  const FIELDS = ['state', 'nextSpawnAt', 'freeze', 'arenas', 'players', 'snapshotAgeS', 'framesSkipped', 'socketsDetached', 'outboundMB', 'roomCapOffset', 'pushesQueued', 'writesPending'];
  const before = await W1.health();
  const w = before && before.worldBoss;
  ok(w && FIELDS.every((f) => f in w), `every 5.13 field before the spawn: ${JSON.stringify(w)}`);
  eq(w && [w.state, w.nextSpawnAt, w.freeze, 'level' in w], ['scheduled', new Date(W1.spawnAt).toISOString(), true, false], 'scheduled, the spawn as ISO 8601 UTC, the freeze on within 30 minutes of it, and no level');
  eq(before && before.supabaseWorldBoss, 'ok', 'supabaseWorldBoss reads ok');
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  ok(before && num(before.rssMB) && num(before.heapMB) && (before.lagP99Ms === null || num(before.lagP99Ms)) && num(before.sockets) && before.sockets >= 1,
    `the process's numbers: ${JSON.stringify(before && { rssMB: before.rssMB, heapMB: before.heapMB, lagP99Ms: before.lagP99Ms, sockets: before.sockets })}`);
  const during = await live(W1);
  const v = during && during.worldBoss;
  ok(!!v, 'the event went live');
  if (v) {
    eq([v.state, v.level, v.arenas, v.freeze], ['live', 1, 1, true], 'live: the level only now, one arena open, the freeze on');
    ok(FIELDS.every((f) => f in v), 'and every field still there');
    ok(v.nextSpawnAt === null || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.nextSpawnAt), `nextSpawnAt is ISO 8601 UTC or null: ${v.nextSpawnAt}`);
  }
});

t.case('a socket that creates a room leaves its arena', async () => {
  const { W1 } = await ready;
  await live(W1);
  const dev = await account(W1, 'tok-dev');
  const devSnap = await joinFight(dev);
  const g = await guest(W1, 'Iron Ace');
  const gSnap = await joinFight(g);
  const h = gSnap.you.h;
  ok(devSnap.ev === gSnap.ev && devSnap.arena === gSnap.arena, 'both are in the one arena');
  const n = dev.frames.length;
  g.send({ type: 'create', mode: 'duel', name: 'Iron Ace', skin: 'olive', loadout: FIVE });
  const mine = await g.wait((f) => f.type === 'wb' && f.op === 'left' && f.h === h && 'why' in f);
  const created = await g.wait((f) => f.type === 'created');
  const told = await until(() => dev.frames.slice(n).find((f) => f.type === 'wb' && f.op === 'left' && f.h === h && !('why' in f)) || null, 5000);
  ok(!!mine && mine.why === 'leave', `the player is told they left the fight: ${JSON.stringify(mine)}`);
  ok(!!created, 'and the room is made');
  ok(!!told, 'and the arena is told the seat went');
  g.send({ type: 'leave' });
  g.ws.close();
  W1.dev = dev;
  W1.devSnap = devSnap;
});

t.case('report and block from a score card handle', async () => {
  const { W1 } = await ready;
  const dev = W1.dev;
  const a2 = await account(W1, 'tok-a2');
  const snapA2 = await joinFight(a2);
  const g2 = await guest(W1, 'Copper Fox');
  const snapG = await joinFight(g2);
  const at = { ev: snapA2.ev, arena: snapA2.arena };
  const hDev = W1.devSnap.you.h, hG = snapG.you.h;
  ok(snapG.ev === at.ev && snapG.arena === at.arena, 'all three in one arena');
  const ask = async (frame, type) => {
    const n = a2.frames.length;
    a2.send(frame);
    return until(() => a2.frames.slice(n).find((f) => f.type === type) || null, 5000);
  };
  // An account: reported and blocked as any player.
  const rep = await ask({ type: 'report', wb: { ...at, h: hDev } }, 'report');
  eq(rep && rep.ok, true, `the account is reported: ${JSON.stringify(rep)}`);
  ok((W1.db.extra.name_reports || []).some((r) => r.reporter === A2 && r.reported === DEV), `its name_reports row: ${JSON.stringify(W1.db.extra.name_reports)}`);
  const blk = await ask({ type: 'block', op: 'add', wb: { ...at, h: hDev } }, 'block');
  ok(blk && blk.op === 'add' && !blk.error, `the account is blocked: ${JSON.stringify(blk)}`);
  ok((W1.db.extra.blocks || []).some((r) => r.blocker === A2 && r.blocked === DEV), `its blocks row: ${JSON.stringify(W1.db.extra.blocks)}`);
  // A player with no account: the report is the log's line, by the fight, and never the handle; a block has nothing to name.
  const rg = await ask({ type: 'report', wb: { ...at, h: hG } }, 'report');
  eq(rg && rg.ok, true, `the player with no account is reported: ${JSON.stringify(rg)}`);
  const line = await until(() => W1.log().split('\n').find((l) => l.startsWith('[report] guest in fight')) || null, 3000);
  eq(line, `[report] guest in fight wb ${at.ev}/${at.arena} "Copper Fox" by ${A2}`, 'the log line names the fight, the name shown and the reporter');
  // NO HANDLE IN THE LOG, as a whole token (task C8f, ruling C10-N34 (3)). A handle is two characters of
  // ABCDEFGHJKMNPQRSTUVWXYZ23456789, and the log always holds 127.0.0.1 and two random ports, so a plain
  // substring test of the whole log failed a correct server whenever a drawn handle was a pair inside them
  // (about 4% of runs: '27' in 127.0.0.1 failed 1 of 4 alone). The server would print a handle bare, quoted, in JSON or
  // after '=', ':' or '/': never inside a longer run of letters and digits, which is what a token is here.
  const handleIn = (text, h) => new RegExp(`(?<![A-Za-z0-9])${h}(?![A-Za-z0-9])`).test(text);
  ok([hG, hDev].every((h) => [h, `"${h}"`, JSON.stringify({ h }), `h: '${h}'`, `h=${h},`, `wb 1/1/${h}`].every((s) => handleIn(`[report] ${s} by x\n`, h)))
    && !handleIn('http://127.0.0.1:51228', '27') && !handleIn('http://127.0.0.1:51228', '28'),
    'the handle is found printed bare, quoted, in JSON or after = and /, and never inside 127.0.0.1 or a port');
  const inLog = W1.log().split('\n').filter((l) => handleIn(l, hG) || handleIn(l, hDev));
  ok(inLog.length === 0, `and no handle (${hG}, ${hDev}) is ever in the log: ${JSON.stringify(inLog)}`);
  const again = await ask({ type: 'report', wb: { ...at, h: hG } }, 'report');
  eq(again && again.error, 'already', 'once a day per reporter and player');
  const bg = await ask({ type: 'block', op: 'add', wb: { ...at, h: hG } }, 'block');
  eq(bg && [bg.op, bg.error], ['add', 'no_account'], 'a block of them answers no_account');
  const stale = await ask({ type: 'report', wb: { ...at, h: 'ZZZZ' } }, 'report');
  eq(stale && stale.error, 'no_such_user', 'a handle the fight does not know is nobody');
  g2.ws.close();
  W1.a2 = a2;
});

t.case('a squad member in a fight is not ready', async () => {
  const { W1 } = await ready;
  const a2 = W1.a2;
  let k = 0;
  const ask = async (frame) => {
    const id = `sq${++k}`;
    a2.send({ ...frame, id });
    return until(() => a2.frames.find((f) => f.type === 'squad' && f.id === id) || null, 5000);
  };
  const made = await ask({ type: 'squad', op: 'create' });
  ok(!!made && made.op === 'state' && !made.error, `a squad is made: ${JSON.stringify(made && { op: made.op, error: made.error })}`);
  const no = await ask({ type: 'squad', op: 'ready', ready: true, loadout: FIVE });
  eq(no && no.error, 'in_fight', 'a Ready while in the fight is refused in_fight');
  const n = a2.frames.length;
  a2.send({ type: 'wb', op: 'leave' });
  await until(() => a2.frames.slice(n).find((f) => f.type === 'wb' && f.op === 'left') || null, 5000);
  const yes = await ask({ type: 'squad', op: 'ready', ready: true, loadout: FIVE });
  eq(yes && yes.ok, true, `once out of the fight the Ready is taken: ${JSON.stringify(yes)}`);
  await ask({ type: 'squad', op: 'leave' });
});

t.case('an old client (no caps) never receives a wb frame', async () => {
  const { W1, old } = await ready;
  // It asks for the fight anyway, as a stray frame would.
  old.send({ type: 'wb', op: 'join', rack: RACK, skin: 'olive' });
  old.send({ type: 'wb', op: 'ping', c: 1 });
  await sleep(1500);
  const h = await W1.health();
  ok(h && h.worldBoss && h.worldBoss.state === 'live', 'through a live event, with its spawn broadcast');
  eq(old.wb().length, 0, 'not one wb frame reached it');
  ok(old.ws.readyState === WebSocket.OPEN, 'and it is still connected');
});

t.case('room cap lowered while live and restored after', async () => {
  const { W1 } = await ready;
  const dev = W1.dev;
  ok(ROOM_MEASURED, `tuning.json carries a measured roomMemMiB (${ROOM_MEM}): without it no arena lowers the cap`);
  const h = await W1.health();
  eq(h && h.worldBoss && h.worldBoss.roomCapOffset, CAP_PER, `while live: one arena of ${CAP_MEM} MiB is ceil(${CAP_MEM} / ${ROOM_MEM}) = ${CAP_PER} rooms`);
  const s = await devAsk(dev, 'status');
  eq(s && s.data && [s.data.roomCap, s.data.roomCapOffset], [250 - CAP_PER, CAP_PER], `and the engine's cap is 250 - ${CAP_PER} = ${250 - CAP_PER}`);
  const end = await devAsk(dev, 'endLive');
  eq(end && end.ok, true, `the developer ends the live boss: ${JSON.stringify(end)}`);
  const after = await until(async () => { const j = await W1.health(); return j && j.worldBoss && j.worldBoss.state !== 'live' && j.worldBoss.roomCapOffset === 0 ? j : null; }, 15000, 200);
  ok(!!after, `after the event the offset is 0: ${JSON.stringify(after && after.worldBoss)}`);
  const s2 = await devAsk(dev, 'status');
  eq(s2 && s2.data && s2.data.roomCap, 250, 'and the engine\'s cap is the full 250 again');
});

t.case('WORLD_BOSS=off: state on false, no schedule, no alerts', async () => {
  const { W2 } = await ready;
  const c = await client(W2);
  c.send({ type: 'hello', caps: ['wb1'], token: 'tok-dev' });
  const s = await c.wait((f) => f.type === 'wb');
  eq(s && [s.op, s.on, s.next, s.live], ['state', false, null, null], 'the state says on false');
  c.send({ type: 'wb', op: 'join', rack: RACK, skin: 'olive' });
  const again = await until(() => c.wb().filter((f) => f.op === 'state').length >= 2 || null, 5000);
  ok(!!again && c.wb().every((f) => f.op === 'state' && f.on === false), 'a join is answered with the same state, and nothing else');
  await sleep(1200);
  const h = await W2.health();
  eq(h && h.worldBoss && [h.worldBoss.state, h.worldBoss.nextSpawnAt, h.worldBoss.freeze], ['off', null, false], '/health says off');
  // (The push path's own probe of its columns still runs: it follows the
  // columns, not the World Boss's switch, server.js probePushColumns.)
  // The retention sweep at boot is the one thing that still runs (7.5;
  // final review S-2, S28): its three updates, and nothing else.
  const touched = W2.db.requests.filter((x) => /^\/rest\/v1\/world_boss_/.test(x.path));
  eq(touched.map((x) => `${x.method} ${x.path.replace(/=lt\.[^&]+&/, '=lt.T&')}`), [
    'PATCH /rest/v1/world_boss_events?state=neq.live&snapshot=not.is.null&select=id',
    'PATCH /rest/v1/world_boss_events?snapshot_at=lt.T&snapshot=not.is.null&select=id',
    'PATCH /rest/v1/world_boss_events?pending_at=lt.T&pending=not.is.null&select=id',
  ], 'no World Boss table is read or written but by the boot\'s retention sweep: no schedule, no event, no alert');
  ok(!/\[wb\]/.test(W2.log()), `and the World Boss logs nothing (${(W2.log().match(/\[wb\][^\n]*/) || [''])[0]})`);
  c.ws.close();
});

t.case('migration missing -> /health worldBoss.state migration_missing, supabaseWorldBoss migration_missing', async () => {
  const { W3 } = await ready;
  const h = await until(async () => { const j = await W3.health(); return j && j.supabaseWorldBoss !== 'unchecked' ? j : null; }, 10000, 150);
  eq(h && [h.worldBoss && h.worldBoss.state, h.supabaseWorldBoss], ['migration_missing', 'migration_missing'], 'both say migration_missing');
  const c = await client(W3);
  c.send({ type: 'hello', caps: ['wb1'] });
  const s = await c.wait((f) => f.type === 'wb');
  eq(s && [s.op, s.on], ['state', false], 'and the state says on false until the migration is there');
  c.ws.close();
});

t.case('SIGTERM writes the final snapshot and releases the lease within 1.5 s', async () => {
  const { W4 } = await ready;
  const h = await live(W4);
  ok(!!h, 'the event is live');
  const c = await account(W4, 'tok-a3');
  await joinFight(c);
  await sleep(300);
  const sentAt = Date.now();
  W4.child.kill('SIGTERM');
  const ex = await W4.exited;
  const rel = W4.db.requests.find((r) => r.method === 'PATCH' && r.at >= sentAt && /\/world_boss_events\?/.test(r.path)
    && r.body && r.body.owner_boot === null && r.body.snapshot && typeof r.body.snapshot === 'object');
  ok(!!rel, `the final snapshot and owner_boot null in one PATCH: ${JSON.stringify(W4.db.requests.filter((r) => r.method === 'PATCH' && r.at >= sentAt).map((r) => [r.path, r.body && Object.keys(r.body)]))}`);
  if (rel) ok(rel.at - sentAt <= 1500, `within 1.5 s of the signal (${rel.at - sentAt} ms)`);
  ok(ex && ex.code === 0 && (!rel || ex.at >= rel.at), `and the process then exits 0 (${JSON.stringify(ex)})`);
  const row = W4.db.fake.tables.world_boss_events.find((r) => r.state === 'live');
  ok(row && row.owner_boot === null && row.snapshot !== null, 'the row keeps the snapshot and has no owner: the next process takes it at once');
});

// ---- the in-process cases (real boss script, real hit volumes) ------------------------------------
// One arena on a virtual clock with the real script, its attacks held.
function arena({ boss = 'cratermaw', script = SCRIPT, volumes = HIT, log = null, attacks = false } = {}) {
  const clock = makeClock();
  const frames = [];
  const fight = createFight({
    level: BOSSES[boss].level, idx: 1, seed: 1, openAt: clock.now(), tuning: TUNING, script, volumes,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }), log,
  });
  if (!attacks) fight.hooks.holdAttacks();
  const A = {
    fight, clock, frames,
    join(id) { return fight.join({ id, name: `Tank ${id.slice(-2)}`, squad: null, rack: [...RACK], skin: 'olive' }, clock.now()); },
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    run(ms, every = 100) { const end = clock.now() + ms; while (clock.now() < end) A.to(Math.min(end, clock.now() + every)); return clock.now(); },
  };
  return A;
}
// A Cannon shot aimed at the boss's body point now, as a bot aims one.
// null when the boss's pose cannot be had (a fault a case laid).
function aimed(A, id) {
  const s = A.fight.seatOf(id);
  let p;
  try {
    const sc = SCRIPT.createScript({ bossId: A.fight.bossId, seed: A.fight.rec.seed, openAt: A.fight.rec.openAt }, structuredClone(A.fight.rec));
    p = SCRIPT.poseAt(sc, A.clock.now());
  } catch { return null; }
  const to = { x: WB_FX + p.x01 * WB_FW, y: p.y01 * WB_H };
  const f = to.x >= s.x ? 1 : -1;
  const sol = solveAim({ from: { x: s.x, y: s.y }, to, facing: f, gravityMul: gravityMul(A.fight.arena), weapon: 'cannon' });
  return sol ? { w: 'cannon', a: sol.a, p: sol.p, f } : null;
}
// The pose with its bone frames broken: `nan` puts a NaN in every frame's
// matrix, `gone` takes every frame away (undefined, which is not the null of
// a bone that is not drawn).
function brokenBones(kind) {
  const poseAt = (s, tMs) => {
    const p = SCRIPT.poseAt(s, tMs);
    if (p.hidden) return p;
    const frames = (part) => (typeof p.boneFrames === 'function' ? p.boneFrames(part) : p.bones || {});
    const out = { ...p };
    delete out.bones;
    Object.defineProperty(out, 'boneFrames', {
      value(part) {
        const fr = { ...frames(part) };
        for (const b of Object.keys(fr)) if (fr[b]) fr[b] = kind === 'nan' ? { ...fr[b], m: fr[b].m.map((v, i) => (i === 3 ? NaN : v)) } : undefined;
        return fr;
      },
    });
    return out;
  };
  return { ...SCRIPT, poseAt };
}

t.case('a shot test that throws is a miss: the fight neither throws nor stalls (C10-N3, C10-N13 S23 (2))', () => {
  // Each fault, beside the same shot with nothing broken (which hits).
  const noForm = { ...HIT, cratermaw: { ...HIT.cratermaw } };
  delete noForm.cratermaw.S;
  const laser = (A) => {
    const at = A.clock.now();
    A.fight.hooks.addRecord({ id: 'las', weapon: 'stinger_laser', t0: at, markerAt: at, impactAt: at + 8000, markers: [], seed: 1, targets: [], show: true });
  };
  const goodLaser = (A) => {
    const at = A.clock.now();
    A.fight.hooks.addRecord({ id: 'las', weapon: 'stinger_laser', t0: at, markerAt: at, impactAt: at + 8000, markers: [{ k: 'line', x0: 21000, x1: 23000 }], seed: 1, targets: [], show: true });
  };
  const faults = [
    { name: 'a missing hit-volume form', boss: 'cratermaw', volumes: noForm },
    { name: 'a bone frame with a NaN in it', boss: 'cratermaw', script: brokenBones('nan') },
    { name: 'a missing bone frame', boss: 'cratermaw', script: brokenBones('gone') },
    { name: 'the Scorpion\'s laser with no marker', boss: 'scorpion', before: laser, control: goodLaser },
  ];
  for (const fault of faults) {
    const play = (broken) => {
      const lines = [];
      const A = arena({ boss: fault.boss, script: broken && fault.script ? fault.script : SCRIPT, volumes: broken && fault.volumes ? fault.volumes : HIT, log: (l) => lines.push(l) });
      A.join(ID(10));
      A.to(A.fight.startAt + 500);
      const shot = aimed(A, ID(10));
      if (broken && fault.before) fault.before(A);
      if (!broken && fault.control) fault.control(A);
      let threw = null, fired = null;
      try { fired = A.fight.fire(ID(10), shot, A.clock.now()); A.run(12000); } catch (e) { threw = e; }
      return { A, lines, threw, fired, hp: A.fight.boss.hp, max: A.fight.boss.max };
    };
    const good = play(false);
    const bad = play(true);
    ok(!good.threw && good.fired && good.fired.ok && good.hp < good.max, `${fault.name}: unbroken, the same aimed shot hits (hp ${good.hp} of ${good.max})`);
    ok(!bad.threw, `${fault.name}: the fight does not throw (${bad.threw && bad.threw.message})`);
    ok(bad.fired && bad.fired.ok && bad.hp === bad.max, `${fault.name}: the shot is a miss on the boss (hp ${bad.hp} of ${bad.max})`);
    ok(bad.lines.length >= 1 && new Set(bad.lines).size === bad.lines.length && bad.lines.every((l) => l.startsWith('[wb] fight ')), `${fault.name}: logged, each fault once: ${JSON.stringify(bad.lines.slice(0, 3))}`);
    // Not stalled: the fight still runs to its clock, and fires again.
    let later = null;
    try { bad.A.to(bad.A.clock.now() + 6000); later = bad.A.fight.fire(ID(10), shotAgain(bad.A), bad.A.clock.now()); bad.A.run(3000); } catch (e) { later = { threw: e.message }; }
    ok(later && later.ok === true && bad.A.fight.state === 'fighting', `${fault.name}: the arena goes on (${JSON.stringify(later)}, ${bad.A.fight.state})`);
  }
});
function shotAgain(A) { return aimed(A, ID(10)) || { w: 'cannon', a: 450, p: 70, f: -1 }; }

t.case('a bot whose copy of the boss throws holds its fire and does not throw (C10-N3)', () => {
  // The Scorpion's laser with no marker throws from the boss script itself,
  // so the bot's own copy throws where it aims; the bot is stepped inside the
  // arena's beat, and a throw there would leave the beat.
  const run = (broken) => {
    const A = arena({ boss: 'scorpion' });
    A.fight.join({ id: ID(31), name: 'CPU 2', squad: null, rack: [...RACK], skin: 'olive', bot: true }, A.clock.now());
    const bot = createBot({ id: ID(31), profile: 'typical', rng: makeRng(9), fight: A.fight, script: SCRIPT, boss: 'scorpion' });
    A.to(A.fight.startAt);
    const at = A.clock.now();
    A.fight.hooks.addRecord({ id: 'las', weapon: 'stinger_laser', t0: at, markerAt: at, impactAt: at + 8000, markers: broken ? [] : [{ k: 'line', x0: 21000, y0: 4000, x1: 23000, y1: 4000, w: 0 }], seed: 1, targets: [], show: true });
    let threw = null;
    try { for (const end = at + 12000; A.clock.now() < end;) { A.to(A.clock.now() + DRIVE_TICK_MS); bot.step(A.clock.now()); } } catch (e) { threw = e; }
    return { threw, shots: A.frames.filter((e) => e.frame.op === 'shot').length };
  };
  const good = run(false), bad = run(true);
  ok(!good.threw && good.shots >= 1, `unbroken, the bot fires (${good.shots} shots)`);
  ok(!bad.threw, `broken, bot.step does not throw (${bad.threw && bad.threw.message})`);
  eq(bad.shots, 0, 'and it holds its fire while its copy of the boss throws');
});

// A shot flown now as the fight flies it (shot-state over game-core), through
// the boss as `view` poses it: its first projectile's end, blast, contact and
// arrival.
function fly(A, id, shot, view) {
  const s = A.fight.seatOf(id);
  let contact = null;
  const st = shotState({
    arenaId: A.fight.arena, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(A.fight.arena).guard, script: view,
    minions: () => [], firer: { x: s.x, y: s.y, facing: shot.f }, t0: A.clock.now(), onContact: (p, i, c) => { if (p === 0) contact = c; },
  });
  const q = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f }).projectiles[0];
  return { x: q.path[q.endIndex][0], y: q.path[q.endIndex][1], end: q.end, blast: q.blast, contact, at: A.clock.now() + Math.round((((q.delay || 0) + q.endIndex) * 1000) / 115) };
}
const viewWith = (A, extra) => {
  const s = SCRIPT.createScript({ bossId: A.fight.bossId, seed: A.fight.rec.seed, openAt: A.fight.rec.openAt }, structuredClone({ ...A.fight.rec, attacks: [...A.fight.rec.attacks, ...extra] }));
  return { bossId: A.fight.bossId, s, poseAt: SCRIPT.poseAt, weakSpotAt: SCRIPT.weakSpotAt, HIT };
};
const unclipped = (view) => ({ ...view, poseAt: (sc, tt) => ({ ...SCRIPT.poseAt(sc, tt), clip: null }) });
const undermineAt = (t0) => ({ id: 'und', weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + 3000, markers: [{ k: 'circle', x: 24000, r: 600 }], seed: 3, targets: [], show: true });
const tenth = (v) => Math.round(v * 10) / 10;

t.case('a blast under a sinking Cratermaw splashes only what shows above its line (C10-N13 S23 (3))', () => {
  // What a point and a splash meet, at +750 ms into an Undermine.
  {
    const A = arena();
    A.join(ID(11));
    A.to(A.fight.startAt + 1000);
    const t0 = A.clock.now();
    A.fight.hooks.addRecord(undermineAt(t0));
    const T = A.to(t0 + 750);
    const view = viewWith(A, []);
    eq(view.s.records.gen, A.fight.rec.gen, 'the copy is at the fight\'s pose generation');
    const pose = SCRIPT.poseAt(view.s, T);
    ok(!pose.hidden && Number.isFinite(pose.clip), `sinking at +750 ms: the clip line at y01 ${pose.clip}`);
    const clipY = pose.clip * WB_H;
    const whole = bossCirclesAt(unclipped(view), T);
    const shown = bossCirclesAt(view, T);
    const cut = shown.filter((c) => c.clipY !== null && c.y + c.r > c.clipY);
    ok(whole.length > shown.length && cut.length > 0, `circles wholly under the line are left out (${whole.length} -> ${shown.length}) and ${cut.length} are cut by it`);
    const under = whole.find((c) => c.y - c.r > clipY + 1);
    const above = shown.find((c) => c.y + 1 < clipY);
    ok(!!under && hitBoss(view, under.x, under.y, T) === null, `a point under the line inside a circle (${under && Math.round(under.y - clipY)} below it) is no contact`);
    ok(!!above && hitBoss(view, above.x, above.y, T) !== null, 'a point above it inside a circle is a contact');
  }
  // In the fight: a shell fired before the Undermine lands on the ground
  // beside the boss while it sinks. Its splash, as the fight settles it, is
  // measured to the circles above the line, not to the boss as it stood.
  const A = arena();
  for (let k = 0; k < 6; k++) A.join(ID(50 + k));
  A.fight.hooks.setMax(A.fight.boss.max);
  const T = A.to(A.fight.startAt + 1000);
  let pick = null;
  for (let k = 0; k < 6 && !pick; k++) {
    const id = ID(50 + k), s = A.fight.seatOf(id), f = s.x < 24900 ? 1 : -1;
    for (const w of ['cannon', 'mortar']) {
      for (let x = 21500; x <= 28300 && !pick; x += 25) {
        const sol = solveAim({ from: { x: s.x, y: s.y }, to: { x, y: surfaceAt(A.fight.terrain, x) - 4 }, facing: f, gravityMul: gravityMul(A.fight.arena), weapon: w });
        if (!sol) continue;
        const shot = { w, a: sol.a, p: sol.p, f };
        const g = fly(A, id, shot, viewWith(A, []));
        const Tu = g.at - 600;
        if (g.end !== 'ground' || Tu <= T + 50) continue;
        const v = viewWith(A, [undermineAt(Tu)]);
        const g2 = fly(A, id, shot, v);
        if (g2.end !== 'ground' || g2.contact || g2.at < Tu + 300 || g2.at > Tu + 950) continue;
        const pose = SCRIPT.poseAt(v.s, g2.at);
        if (pose.hidden || !Number.isFinite(pose.clip)) continue;
        const R = g2.blast.r * 1.56;
        const want = tenth(splashToCircles(g2.x, g2.y, R, g2.blast.dmg, bossCirclesAt(v, g2.at)));
        const asStood = tenth(splashToCircles(g2.x, g2.y, R, g2.blast.dmg, bossCirclesAt(unclipped(v), g2.at).map((c) => ({ ...c, clipY: null }))));
        if (want > 0 && asStood > want) pick = { id, shot, Tu, g2, want, asStood, clipY: pose.clip * WB_H };
      }
    }
  }
  ok(!!pick, 'a shell that lands beside the boss while it sinks, within its splash');
  if (!pick) return;
  eq(A.fight.fire(pick.id, pick.shot, A.clock.now()).ok, true, `fired (${JSON.stringify(pick.shot)})`);
  A.to(pick.Tu);
  A.fight.hooks.addRecord(undermineAt(pick.Tu));
  A.to(pick.g2.at + 1);
  const imp = A.frames.filter((e) => e.frame.op === 'impact').map((e) => ({ at: e.at, f: e.frame }));
  ok(imp.length === 1 && imp[0].f.crater && imp[0].f.burst === null, `it lands on the ground, digging its crater (${JSON.stringify(imp.map((e) => e.f.crater))})`);
  if (imp.length === 1) {
    ok(pick.g2.y > pick.clipY, `under the boss's line (${Math.round(pick.g2.y - pick.clipY)} below it)`);
    eq(imp[0].f.dmg, pick.want, `the fight splashes the boss by what shows above the line (${pick.want}), not by the boss as it stood (${pick.asStood})`);
    eq(imp[0].f.hp, A.fight.boss.max - pick.want, 'and the bar is down by it');
  }
});

t.case('a bot holds its fire while Cratermaw is burrowed and fires within one retry step of it showing (C10-N36)', () => {
  // The real boss script: an Undermine laid at t0 has Cratermaw hidden (burrow 1, drawn as
  // nothing) from about t0 + 1.06 s to t0 + 3.0 s. The bot is ready as the fight starts and
  // fires 0.9 s later (a fixed delay), with no aim error and no weak-spot share; the Undermine is
  // laid 1 s before the start, so that shot falls while the body is hidden. bots.js's retry step
  // is 500 ms (RETRY_MS).
  const A = arena();
  A.fight.join({ id: ID(32), name: 'CPU 3', squad: null, rack: [...RACK], skin: 'olive', bot: true }, A.clock.now());
  const fires = [];
  const watched = new Proxy(A.fight, {
    get(target, k) {
      if (k === 'fire') return (id, shot, now) => { const r = target.fire(id, shot, now); fires.push({ at: now, shot: { ...shot }, r }); return r; };
      const v = Reflect.get(target, k);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const prof = { errorDeg: 0, fireAfter: [900, 0], weakFrac: 0, dodge: [0, 500], specials: 0 };
  const bot = createBot({ id: ID(32), profile: prof, rng: makeRng(5), fight: watched, script: SCRIPT, boss: 'cratermaw' });
  const start = A.fight.startAt, t0 = start - 1000;
  A.fight.hooks.addRecord(undermineAt(t0));
  const copy = SCRIPT.createScript({ bossId: 'cratermaw', seed: A.fight.rec.seed, openAt: A.fight.rec.openAt }, structuredClone(A.fight.rec));
  let h0 = null, h1 = null;
  for (let at = t0; at < t0 + 6000 && h1 === null; at += 5) {
    const hidden = SCRIPT.poseAt(copy, at).hidden === true;
    if (hidden && h0 === null) h0 = at;
    if (!hidden && h0 !== null) h1 = at;
  }
  ok(h0 !== null && h1 !== null && h0 <= start + 900 && start + 900 < h1, `hidden from +${h0 - t0} to +${h1 - t0} ms, over its shot at the start + 0.9 s (+${start + 900 - t0} ms)`);
  while (!fires.length && A.clock.now() < start + 8000) { A.to(A.clock.now() + DRIVE_TICK_MS); bot.step(A.clock.now()); }
  const f = fires[0];
  if (!ok(f && f.r && f.r.ok, 'it fired, and the fight took the shot')) return;
  ok(f.at >= h1 && f.at < h1 + 500 + DRIVE_TICK_MS, `its shot ${f.at - h1} ms after the body showed: none while hidden, then within one retry step (+ a tick)`);
  ok(SCRIPT.poseAt(copy, f.at).hidden === false, 'the body shows at that moment');
  const want = aimed(A, ID(32));
  eq([f.shot.a, f.shot.p, f.shot.f], [want.a, want.p, want.f], 'aimed at the body as it stands at that moment');
});

t.case('a client rebuilds the fight\'s pose generation after a size step (RL-7)', () => {
  const A = arena();
  for (let k = 20; k < 25; k++) A.join(ID(k));
  A.to(A.fight.startAt + 200);
  for (let k = 20; k < 25; k++) A.fight.fire(ID(k), { w: 'cannon', a: 600, p: 40, f: k % 2 ? 1 : -1 }, A.clock.now());
  A.run(8000);
  const grows = A.frames.filter((e) => e.frame.op === 'grow' && e.frame.size !== 'S');
  ok(A.fight.rec.size.length >= 1 && grows.length >= 1, `a size step happened (${JSON.stringify(A.fight.rec.size)})`);
  if (grows.length) eq(grows[0].frame.at, A.fight.rec.size[0].at, 'its grow frame carries the size record\'s own moment (C3)');
  const snap = snapFrame(A.fight, ID(20), A.clock.now());
  const s = SCRIPT.createScript({ bossId: 'cratermaw', seed: snap.seed, openAt: A.fight.rec.openAt }, snap.boss.script);
  eq(s.records.gen, A.fight.rec.gen, 'script.records.gen === fight.rec.gen, from the snap a joiner is sent');
  eq(snap.boss.gen, A.fight.rec.gen, 'and the snap says that generation');
});

t.case('a real damage stage reaches the bots\' copy of the boss (C10-N16 (2), C10-N18 (5))', () => {
  const made = [];
  const watched = { ...SCRIPT, createScript: (info, records) => { const s = SCRIPT.createScript(info, records); made.push({ records: structuredClone(records), s }); return s; } };
  const A = arena({ boss: 'scorpion' });
  A.fight.hooks.setMax(120);
  A.fight.join({ id: ID(30), name: 'CPU 1', squad: null, rack: [...RACK], skin: 'olive', bot: true }, A.clock.now());
  const bot = createBot({ id: ID(30), profile: 'typical', rng: makeRng(7), fight: A.fight, script: watched, boss: 'scorpion' });
  const end = A.fight.startAt + 60000;
  while (A.clock.now() < end && A.fight.rec.stages.length === 0) { A.to(A.clock.now() + DRIVE_TICK_MS); bot.step(A.clock.now()); }
  ok(A.fight.rec.stages.length >= 1, `the bot's own shells took the bar past a stage (${A.fight.boss.hp} of ${A.fight.boss.max}, stages ${JSON.stringify(A.fight.rec.stages)})`);
  const firstStage = made.length;
  const until2 = A.clock.now() + 15000;
  while (A.clock.now() < until2 && made.length === firstStage) { A.to(A.clock.now() + DRIVE_TICK_MS); bot.step(A.clock.now()); }
  const last = made[made.length - 1];
  ok(made.length > firstStage, `the bot made a copy of the boss after the stage (${made.length} copies)`);
  if (last) {
    eq(last.records.stages, A.fight.rec.stages, 'its copy has the fight\'s stage records');
    eq(last.s.records.gen, A.fight.rec.gen, 'and the fight\'s pose generation');
  }
});

// ---- The damage stage on every client (final review S-1; ruling C10-N42 (1), task S27) -----------
// The server's damage-stage records reach the clients as the server writes them: a stage frame from
// checkStage the moment the health changes the stage, and the snap's stages, which wb-state build()
// keeps, so a join, a resume and a reconnect start from them. A client never works the stage out from
// the bar. Here a real fight on the real script and hit volumes is taken past a stage by one shell
// (the breaker) while another flies: that shell is flown by the server (fight.js, re-tested at the
// stage) and by a client (wb-state from the snap and every frame since, its shells flown by wb-shells
// over the real game-core and shot-state, watched), and both must end it the same way, on the same
// part or on none, at the same moment. It is a shell the stage moves: flown against the boss as a
// client without the stage poses it, it ends otherwise, so the case cannot pass without the stage.
// Then a player joins, one who missed the stage frame resumes, and a shell the stage moves is fired
// and flown by the joiner's client.
// The bosses whose hit volumes follow the stage (the first case derives the list and holds it to this).
const STAGED_BOSSES = ['scorpion', 'hydra', 'stormwing', 'warden'];
const STAGE_SEATS = [70, 71, 72, 73, 74, 75].map(ID);
const STAGE_JOINER = ID(76);
// One Cannon hit (25) takes the bar from full to 5%, the deepest stage of every boss; the bar is then
// raised to HOLD_BAR at that percentage (setMax keeps it, 4.2), so no later hit moves the stage again
// or ends the fight.
const BREAK_MAX = 25 / 0.95, HOLD_BAR = 1e6;
const STAGE_STEP_MS = 5;
// Where a shell the stage moves is looked for, from each seat but the breaker's: every degree from
// 10 to 85 and every 2 of power from 20 to 100 (tenths of a degree, as a shot frame has them). Across
// the stage its end must come AFTER_STAGE_MS or more after the stage's moment, so the server's re-test
// (which keeps every answer at or before that moment) is the one that moves it.
const AIM_GRID = { a0: 100, a1: 850, da: 10, p0: 20, p1: 100, dp: 2 };
const AFTER_STAGE_MS = 30;

// The bosses whose hit volumes follow the damage stage: those whose pose places other circles at
// some stage than at a full bar (boss-script.js derive(a, stage); the Cratermaw's derive reads none).
const stagesOf = (boss) => [...new Set([1, 0.5, 0.2, 0.05].map((hp) => SCRIPT.stageOf(boss, hp)))];
const circlesKey = (boss, s, tm) => bossCirclesAt({ bossId: boss, s, poseAt: SCRIPT.poseAt, weakSpotAt: SCRIPT.weakSpotAt, HIT }, tm)
  .map((c) => `${c.part}:${c.x}:${c.y}:${c.r}`).sort().join('|');
function stageMoves(boss) {
  const full = SCRIPT.createScript({ bossId: boss, seed: 1, openAt: 0 });
  for (const st of stagesOf(boss).slice(1)) {
    const s = SCRIPT.createScript({ bossId: boss, seed: 1, openAt: 0 });
    SCRIPT.applyRecord(s, { kind: 'stage', stage: st, at: 9000 });
    for (let tm = 9100; tm < 30000; tm += 1500) if (circlesKey(boss, full, tm) !== circlesKey(boss, s, tm)) return true;
  }
  return false;
}

// A shell's end, {end, endIndex, part (null for none), weak, at}, as the server's flight has it.
const outcome = (end, endIndex, offset, contact, t0) => ({
  end, endIndex, part: contact ? contact.part : null, weak: contact ? !!contact.weak : null, at: t0 + Math.round(((offset + endIndex) * 1000) / PLAYBACK_HZ),
});
const sameEnd = (x, y) => x.end === y.end && x.endIndex === y.endIndex && x.part === y.part && x.weak === y.weak && x.at === y.at;
// A shell's first projectile fired at t0 from seat `id` over `ground` (the ground at t0), flown as the
// fight flies it against boss script s.
function flyAt(A, id, shot, s, t0, ground) {
  const seat = A.fight.seatOf(id);
  let contact = null;
  const st = shotState({
    arenaId: A.fight.arena, terrain: Int16Array.from(ground), guard: baseTerrain(A.fight.arena).guard,
    script: { bossId: A.fight.bossId, s, poseAt: SCRIPT.poseAt, weakSpotAt: SCRIPT.weakSpotAt, HIT },
    minions: () => [], firer: { x: seat.x, y: seat.y, facing: shot.f }, t0, onContact: (p, i, c) => { if (p === 0) contact = c; },
  });
  const q = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f }).projectiles[0];
  return outcome(q.end, q.endIndex, q.delay || 0, contact, t0);
}
const scriptOfRec = (A, rec) => SCRIPT.createScript({ bossId: A.fight.bossId, seed: A.fight.rec.seed, openAt: A.fight.rec.openAt }, structuredClone(rec));
// The boss as a client without the stage records poses it: every record of the fight's but its stages.
const unstaged = (A) => scriptOfRec(A, { ...A.fight.rec, stages: [] });

// The first shell of AIM_GRID, from one of `ids`, fired at t0 over `ground`, that the stage moves: its
// ends against the boss as the server poses it now and as a client without the stage poses it differ,
// both after `after`. {id, shot, staged, unstaged}, or null.
function stageMovedShot(A, ids, t0, ground, after) {
  const s = scriptOfRec(A, A.fight.rec), old = unstaged(A);
  for (const id of ids) {
    const f = WB_FX + SCRIPT.poseAt(s, t0).x01 * WB_FW >= A.fight.seatOf(id).x ? 1 : -1;
    for (let a = AIM_GRID.a0; a <= AIM_GRID.a1; a += AIM_GRID.da) {
      for (let p = AIM_GRID.p0; p <= AIM_GRID.p1; p += AIM_GRID.dp) {
        const shot = { w: 'cannon', a, p, f };
        const x = flyAt(A, id, shot, old, t0, ground);
        if (x.at < after) continue;
        const y = flyAt(A, id, shot, s, t0, ground);
        if (y.at >= after && !sameEnd(x, y)) return { id, shot, staged: y, unstaged: x };
      }
    }
  }
  return null;
}

// A client of seat `id`, as wb.js runs one: its Fight from the snap it is sent now, then every frame the
// arena sends it (the broadcasts and its own) applied in the order they came, each shot, reend and
// impact frame handed to its shells after. wb-shells flies over the real game-core and shot-state,
// watched: each flight's first projectile, as this client flew it, is kept by shot id as an outcome
// with n, the flights so far. A burst kept from an earlier flight (a point already shown) keeps that
// flight's part, as wb-shells keeps its contact.
function clientOf(A, id) {
  const C = { id, f: clientFight(snapFrame(A.fight, id, A.clock.now())), from: A.frames.length, flights: new Map() };
  let shotId = null, cur = null;
  const watchedState = (o) => {
    cur = { t0: o.t0, told: null };
    return shotState({ ...o, onContact: (p, i, c) => { if (p === 0) cur.told = c; if (o.onContact) o.onContact(p, i, c); } });
  };
  const sim = (st, s) => {
    const r = simulateShot(st, s);
    if (shotId !== null && cur) {
      const q = r.projectiles[0], was = C.flights.get(shotId);
      const contact = cur.told || (q.end === 'burst' && was && was.part !== null ? { part: was.part, weak: was.weak } : null);
      C.flights.set(shotId, { ...outcome(q.end, q.endIndex, q.delay || 0, contact, cur.t0), n: (was ? was.n : 0) + 1 });
    }
    return r;
  };
  C.shells = createShells({ world: C.f.world, fight: C.f, sim, shotState: watchedState, youH: C.f.you.h });
  C.pump = () => {
    for (; C.from < A.frames.length; C.from++) {
      const { to, frame: m } = A.frames[C.from];
      if (to !== null && to !== id) continue;
      applyFrame(C.f, m);
      shotId = m.id === undefined ? null : m.id;
      if (m.op === 'shot') C.shells.onShot(m);
      else if (m.op === 'reend') C.shells.onReend(m);
      else if (m.op === 'impact') C.shells.onImpact(m);
      shotId = null;
    }
  };
  return C;
}
// The server's end of shot `id`'s first projectile while it is still in flight (fight.shells()), else null.
function serverEnd(A, id) {
  const sh = A.fight.shells().find((x) => x.frame.id === id);
  if (!sh) return null;
  const q = sh.proj[0];
  return { end: q.end, endIndex: q.endIndex, part: q.contact ? q.contact.part : null, weak: q.contact ? !!q.contact.weak : null, at: q.at };
}
// Fires `shot` from seat `id` now and steps the arena until it has landed, pumping `clients` after each
// step: {sid (its shot id), server (its end as the server last had it, after every re-test)}.
function fireAndLand(A, id, shot, clients, onStep = () => {}) {
  const n = A.frames.length;
  const r = A.fight.fire(id, shot, A.clock.now());
  const h = A.fight.seatOf(id).h;
  const fr = A.frames.slice(n).find((e) => e.frame.op === 'shot' && e.frame.h === h);
  if (!r.ok || !fr) return { sid: null, server: null, why: r.why || 'no shot frame' };
  const sid = fr.frame.id;
  let server = serverEnd(A, sid);
  for (const C of clients) C.pump();
  const end = A.clock.now() + 26000;
  while (A.clock.now() < end) {
    A.to(A.clock.now() + STAGE_STEP_MS);
    onStep();
    for (const C of clients) C.pump();
    const now = serverEnd(A, sid);
    if (!now) break;
    server = now;
  }
  return { sid, server };
}

// One boss's fight across its stage, run once and kept for both cases: {A, tb, stage (the record),
// P (the stage-moved shell), sid, server, C (the firer's own client, from the snap before the stage),
// R (a client from that snap too, of a seat that disconnects before the stage and is never sent its
// frames), gone (that seat)}.
const stageFights = new Map();
function stageFight(boss) {
  if (stageFights.has(boss)) return stageFights.get(boss);
  const setUp = () => {
    const A = arena({ boss });
    for (const id of STAGE_SEATS) A.join(id);
    A.to(A.fight.startAt + 3000);
    return A;
  };
  // A first run: when the breaker takes the bar past a stage, and a shell, fired with it, that the stage moves.
  const D = setUp();
  D.fight.hooks.setMax(BREAK_MAX);
  const tb = D.clock.now(), ground = Int16Array.from(D.fight.terrain), breaker = aimed(D, STAGE_SEATS[0]);
  D.fight.fire(STAGE_SEATS[0], breaker, tb);
  while (D.fight.rec.stages.length === 0 && D.clock.now() < tb + 5000) D.to(D.clock.now() + STAGE_STEP_MS);
  const stage = D.fight.rec.stages[0] || null;
  if (!stage) { stageFights.set(boss, { boss, stage: null, why: `the breaker took no stage (${JSON.stringify(D.fight.boss)})` }); return stageFights.get(boss); }
  D.fight.hooks.setMax(HOLD_BAR);
  const P = stageMovedShot(D, STAGE_SEATS.slice(1), tb, ground, stage.at + AFTER_STAGE_MS);
  if (!P) { stageFights.set(boss, { boss, stage, P: null, why: 'no shell in the grid that the stage moves' }); return stageFights.get(boss); }
  // The fight itself: the same arena, the breaker and that shell fired together.
  const A = setUp();
  const gone = STAGE_SEATS.slice(1).reverse().find((id) => id !== P.id);
  const C = clientOf(A, P.id), R = clientOf(A, gone);
  A.fight.hooks.setMax(BREAK_MAX);
  A.fight.disconnect(gone, A.clock.now());
  A.fight.fire(STAGE_SEATS[0], breaker, A.clock.now());
  let held = false;
  const { sid, server, why } = fireAndLand(A, P.id, P.shot, [C], () => {
    if (!held && A.fight.rec.stages.length) { A.fight.hooks.setMax(HOLD_BAR); held = true; }
  });
  const F = { boss, A, tb, stage, P, sid, server, C, R, gone, why };
  stageFights.set(boss, F);
  return F;
}

t.case('a shell in flight across a damage stage ends on every client as on the server (S27, final review S-1)', () => {
  eq(Object.keys(BOSSES).filter(stageMoves), STAGED_BOSSES, 'the bosses whose hit volumes follow the damage stage (the Cratermaw\'s do not)');
  for (const boss of STAGED_BOSSES) {
    const F = stageFight(boss);
    if (!ok(F.stage && F.P, `${boss}: a breaker takes the bar past a stage and a shell in the grid is moved by it (${F.why || ''})`)) continue;
    const { A, stage, P, sid, server, C } = F;
    ok(sid !== null, `${boss}: the shell was fired (${F.why || 'ok'})`);
    eq(A.fight.rec.stages[0], stage, `${boss}: the fight's stage record is the first run's (${JSON.stringify(stage)}), so the shell is the one looked for`);
    eq(SCRIPT.stageOf(boss, A.fight.boss.hp / A.fight.boss.max), stage.stage, `${boss}: and the bar is at that stage`);
    // One stage frame for each stage record, carrying it, and sent before the re-test's reend frames.
    const frames = A.frames.filter((e) => e.frame.op === 'stage');
    eq(frames.map((e) => ({ stage: e.frame.stage, at: e.frame.at })), A.fight.rec.stages, `${boss}: a stage frame for each stage record, carrying it`);
    ok(frames.every((e) => e.to === null), `${boss}: broadcast to the arena`);
    const iStage = A.frames.findIndex((e) => e.frame.op === 'stage');
    const iReend = A.frames.findIndex((e) => e.frame.op === 'reend' && e.frame.id === sid);
    ok(iStage >= 0 && iReend > iStage, `${boss}: the stage frame (${iStage}) comes before the shell's reend frame (${iReend})`);
    // The shell, on the server and on the client.
    ok(server !== null && !sameEnd(server, P.unstaged), `${boss}: the server ends the shell otherwise than a client without the stage would (${JSON.stringify(server)} / ${JSON.stringify(P.unstaged)})`);
    eq(server, P.staged, `${boss}: the server's end is the shell's flight against the staged boss`);
    const mine = C.flights.get(sid) || null;
    ok(mine !== null && mine.n >= 2, `${boss}: the client flew the shell at its shot frame and again after the stage (${mine && mine.n} flights)`);
    if (mine) {
      const { n, ...end } = mine;
      eq(end, server, `${boss}: the client ends the shell on the same part, or none, at the same moment as the server`);
    }
    eq(C.f.boss.script.records.stages, A.fight.rec.stages, `${boss}: the client's boss script has the fight's stage records`);
    eq(SCRIPT.poseAt(C.f.boss.script, A.clock.now()).stage, stage.stage, `${boss}: and poses the boss at the stage`);
    eq(C.f.boss.gen, A.fight.rec.gen, `${boss}: and counts the fight's pose generation`);
  }
});

t.case('a player who joins, resumes or reconnects after a damage stage poses the boss at it and flies its shells as the server does (S27)', () => {
  for (const boss of STAGED_BOSSES) {
    const F = stageFight(boss);
    if (!ok(F.stage && F.P && F.A, `${boss}: the stage fight ran (${F.why || ''})`)) continue;
    const { A, stage, R, gone } = F;
    A.to(F.tb + COOLDOWN_MS + 1000);
    const now = () => A.clock.now();
    // A reconnect: a seat that dropped before the stage comes back and is sent a snap, which its Fight takes as a resume.
    ok(A.fight.reconnect(gone, now()), `${boss}: the dropped seat reconnects`);
    eq(R.f.boss.script.records.stages, [], `${boss}: its client missed the stage frame`);
    const tags = applyFrame(R.f, snapFrame(A.fight, gone, now()));
    R.from = A.frames.length;   // from the snap on, it is sent the arena's frames again
    ok(tags.includes('boss'), `${boss}: the resume snap rebuilds its boss`);
    eq(R.f.boss.script.records.stages, A.fight.rec.stages, `${boss}: a resume snap gives the fight's stage records`);
    eq(SCRIPT.poseAt(R.f.boss.script, now()).stage, stage.stage, `${boss}: and the boss is posed at the stage`);
    // A join: a new player's Fight from its snap.
    ok(A.join(STAGE_JOINER).ok, `${boss}: a player joins after the stage`);
    const J = clientOf(A, STAGE_JOINER);
    eq(J.f.boss.script.records.stages, A.fight.rec.stages, `${boss}: the joiner's snap gives the fight's stage records`);
    eq(SCRIPT.poseAt(J.f.boss.script, now()).stage, stage.stage, `${boss}: and the joiner poses the boss at the stage`);
    eq(J.f.boss.gen, A.fight.rec.gen, `${boss}: and counts the fight's pose generation`);
    // A shell the stage moves, fired now, flown by the server and by the joiner's client.
    const Q = stageMovedShot(A, [STAGE_JOINER, ...STAGE_SEATS.slice(1)], now(), A.fight.terrain, now());
    if (!ok(Q, `${boss}: a shell in the grid that the stage moves, fired after it`)) continue;
    const { sid, server, why } = fireAndLand(A, Q.id, Q.shot, [J, R]);
    ok(sid !== null, `${boss}: the shell was fired (${why || 'ok'})`);
    ok(server !== null && !sameEnd(server, Q.unstaged), `${boss}: the server ends it otherwise than a client without the stage would (${JSON.stringify(server)} / ${JSON.stringify(Q.unstaged)})`);
    for (const [who, X] of [['the joiner', J], ['the reconnected player', R]]) {
      const mine = X.flights.get(sid) || null;
      ok(mine !== null, `${boss}: ${who}'s client flew it`);
      if (mine) {
        const { n, ...end } = mine;
        eq(end, server, `${boss}: ${who}'s client ends it on the same part, or none, at the same moment as the server`);
      }
    }
  }
});

// Markers of each weapon's own kind (attacks.js), at the middle of the field.
function markersFor(w, at) {
  const W = WEAPONS[w], n = W.count ? W.count[0] : 1, out = [];
  for (let i = 0; i < n; i++) {
    const x = 23000 + i * 700;
    if (W.marker === 'circle') out.push({ k: 'circle', x, r: W.r, ...(W.apartMs ? { at: at + 1500 + i * W.apartMs } : {}) });
    else if (W.marker === 'strip') out.push({ k: 'strip', x0: x - W.len / 2, x1: x + W.len / 2 });
    else if (W.marker === 'line') out.push({ k: 'line', x0: x - W.len / 2, y0: 4000, x1: x + W.len / 2, y1: 4000, w: 0 });
    else if (W.marker === 'beam') out.push({ k: 'beam', x, w: W.w });
    else if (W.marker === 'chain') out.push({ k: 'chain', h: 'AAAA' });
  }
  return out;
}
t.case('every boss\'s moving attacks start a pose generation, through the script\'s MOVES (C9-F10)', () => {
  let n = 0;
  for (const boss of Object.keys(BOSSES)) {
    const A = arena({ boss });
    A.to(A.fight.startAt + 100);
    const ws = Object.keys(WEAPONS).filter((w) => WEAPONS[w].boss === boss);
    const moving = ws.filter((w) => SCRIPT.MOVES[w] === true);
    ok(moving.length >= 1, `${boss} has moving attacks (${moving.join(', ')})`);
    for (const w of ws) {
      const at = A.clock.now();
      const before = A.fight.rec.gen;
      A.fight.hooks.addRecord({ id: `m-${w}`, weapon: w, t0: at, markerAt: at, impactAt: at + 3000, markers: markersFor(w, at), seed: 1, targets: [], show: true });
      eq(A.fight.rec.gen - before, SCRIPT.MOVES[w] === true ? 1 : 0, `${boss} ${w}: ${SCRIPT.MOVES[w] === true ? 'a new generation' : 'no new generation'}`);
      n++;
      A.to(at + 100);
    }
  }
  ok(n >= 25, `${n} attacks of the five bosses checked`);
});

t.case('a joiner\'s snap carries a tracking attack\'s lock record (C9-F7)', () => {
  const A = arena({ attacks: true });
  A.join(ID(40));
  A.to(A.fight.startAt + 100);
  A.fight.hooks.forceAttack('undermine', [ID(40)]);
  // The boss attacks players who have fired (the active crowd).
  A.fight.fire(ID(40), { w: 'cannon', a: 450, p: 20, f: A.fight.seatOf(ID(40)).side }, A.clock.now());
  let lock = null;
  const end = A.clock.now() + 20000;
  while (A.clock.now() < end && !lock) {
    A.to(A.clock.now() + 100);
    const atks = A.fight.rec.attacks.filter((a) => a.weapon === 'undermine');
    lock = atks.find((a) => Number.isFinite(a.lockAt)) || null;
  }
  ok(!!lock, 'the Undermine locked on its target');
  if (lock) {
    A.join(ID(41));
    const snap = snapFrame(A.fight, ID(41), A.clock.now());
    const same = snap.boss.script.attacks.filter((a) => a.id === lock.id);
    ok(same.length === 2 && !Number.isFinite(same[0].lockAt) && same[1].lockAt === lock.lockAt, `the snap has the first record and its lock, in that order (${same.length})`);
    const s = SCRIPT.createScript({ bossId: 'cratermaw', seed: snap.seed, openAt: A.fight.rec.openAt }, snap.boss.script);
    eq(s.records.gen, A.fight.rec.gen, 'and a joiner rebuilds the fight\'s generation from it');
  }
});


// ---- Which bosses' weak spots are never exposed (spec 2.8, 4.4; ruling C10-N37, task S24d) -------
// bots.js's ALWAYS_OPEN is DERIVED from the boss script: the bosses whose weakSpotAt never says
// exposed, at which a skilled bot uses its specials on every shot. Each boss is driven here through
// every phase and its mega form in a real fight on the real script (a developer's test arena, so
// the merge can be called), twice: merged in phase 3, and merged in phase 1 and then on through
// phases 2 and 3 in the mega form. Three typical bots fire at it; the bar's maximum is set low to
// cross into the next phase and high to hold it there (setMax keeps the bar's percentage). In each
// phase the boss throws each of that phase's weapons in turn (forceAttack), in the mega form each
// of the mega form's weapons too, besides the attacks it picks itself. The boss as the bots see it
// (bots.js's copy: the fight's records without the minions') is then sampled every 50 ms from the
// opening to 5 s after the last weapon landed.
const HOLD_MAX = 1e6, CROSS_MAX = 300;
const weaponsOf = (boss, k, mega) => [...new Set([...BOSS_AI[boss].phases[k], ...(mega ? BOSS_AI[boss].mega : [])].map((x) => x.w))];
function everyPhase(boss, mergeIn) {
  const clock = makeClock();
  const fight = createFight({
    level: BOSSES[boss].level, idx: 1, seed: 1, openAt: clock.now(), tuning: TUNING, script: SCRIPT, volumes: HIT, out: () => {}, test: true,
  });
  const ids = [ID(51), ID(52), ID(53)];
  ids.forEach((id, k) => fight.join({ id, name: `CPU ${k + 1}`, squad: null, rack: [...RACK], skin: 'olive', bot: true }, clock.now()));
  const bots = ids.map((id, k) => createBot({ id, profile: 'typical', rng: makeRng(50 + k), fight, script: SCRIPT, boss }));
  const tick = () => { clock.advance(DRIVE_TICK_MS); fight.step(clock.now()); for (const b of bots) b.step(clock.now()); };
  const phaseOf = () => Math.max(1, ...fight.rec.phases.map((p) => p.phase));
  const thrown = [], missed = [];   // 'phase[m] weapon' of each weapon thrown on request (m: in the mega form)
  // A record laid since the request is one not among those held at it. Never an index into the list:
  // the fight drops a minion's bolt from it when the bolt lands (fight.js endMinionAttack), so the
  // records after it move down, and a weapon laid in the meantime would sit below the old length
  // (ruling C10-N38: under the gated tuning a Sentinel's bolt in the air at the request hid the
  // Warden's Black Sun and Sun Chakrams in mega phase 2).
  const throwEach = (ws) => {
    for (const w of ws) {
      const had = new Set(fight.rec.attacks), until = clock.now() + 30000;
      fight.hooks.forceAttack(w);
      let a = null;
      while (!a && clock.now() < until) { tick(); a = fight.rec.attacks.find((x) => !had.has(x) && x.weapon === w) || null; }
      if (!a) { missed.push(`${w} in phase ${phaseOf()}`); continue; }
      thrown.push(`${phaseOf()}${fight.rec.megaAt !== null ? 'm' : ''} ${w}`);
      while (clock.now() < a.impactAt + 5000) tick();
    }
  };
  fight.hooks.setMax(HOLD_MAX);
  while (clock.now() < fight.startAt) tick();
  for (const k of [1, 2, 3]) {
    if (k > 1) {
      fight.hooks.setMax(CROSS_MAX);
      const until = clock.now() + 180000;
      while (phaseOf() < k && clock.now() < until) tick();
      fight.hooks.setMax(HOLD_MAX);
    }
    throwEach(weaponsOf(boss, k, fight.rec.megaAt !== null));
    if (k === mergeIn) {
      const called = fight.forceMerge(clock.now()), until = clock.now() + 30000;
      while (fight.rec.megaAt === null && clock.now() < until) tick();
      if (!called || fight.rec.megaAt === null) { missed.push(`the merge in phase ${k}`); continue; }
      while (clock.now() < fight.rec.megaAt + 7000) tick();
      throwEach(weaponsOf(boss, k, true));
    }
  }
  // Every 50 ms of the fight, the weak spot as the bots' copy of the boss sees it.
  const r = fight.rec, minion = `minion_${BOSSES[boss].minion}`;
  const copy = SCRIPT.createScript({ bossId: boss, seed: r.seed, openAt: r.openAt }, structuredClone({
    seed: r.seed, openAt: r.openAt, startAt: r.startAt, size: r.size, phases: r.phases, stages: r.stages,
    attacks: r.attacks.filter((a) => a.weapon !== minion), megaAt: r.megaAt, end: r.end, gen: r.gen,
  }));
  const by = {};   // 'p1' .. 'p3', 'mega p1' .. 'mega p3': [samples, exposed]
  for (let at = r.openAt; at <= clock.now(); at += 50) {
    const p = Math.max(1, ...r.phases.filter((x) => x.at <= at).map((x) => x.phase));
    const key = `${r.megaAt !== null && at >= r.megaAt ? 'mega ' : ''}p${p}`;
    by[key] = by[key] || [0, 0];
    by[key][0]++;
    if (SCRIPT.weakSpotAt(copy, at).exposed === true) by[key][1]++;
  }
  return { state: fight.state, phases: r.phases.map((x) => x.phase), thrown, missed, by };
}

t.case('ALWAYS_OPEN is exactly the bosses whose weak spot is never exposed, through every phase and the mega form (C10-N37)', () => {
  ok(Object.isFrozen(ALWAYS_OPEN), 'ALWAYS_OPEN is frozen');
  let threw = false;
  try { ALWAYS_OPEN.add('cratermaw'); } catch { threw = true; }
  ok(threw && !ALWAYS_OPEN.has('cratermaw'), 'and cannot be added to');
  const never = [];
  for (const boss of Object.keys(BOSSES)) {
    let exposed = 0;
    const seen = [];
    for (const mergeIn of [3, 1]) {
      const F = everyPhase(boss, mergeIn);
      const want = [1, 2, 3].flatMap((k) => [
        ...weaponsOf(boss, k, k > mergeIn).map((w) => `${k}${k > mergeIn ? 'm' : ''} ${w}`),
        ...(k === mergeIn ? weaponsOf(boss, k, true).map((w) => `${k}m ${w}`) : []),
      ]);
      ok(F.state === 'fighting' && F.missed.length === 0 && JSON.stringify(F.phases) === '[2,3]',
        `${boss}, merged in phase ${mergeIn}: still fighting, phases 2 and 3 in turn, the merge called (missed: ${F.missed.join(', ') || 'none'})`);
      eq(F.thrown, want, `${boss}, merged in phase ${mergeIn}: each phase's weapons thrown in it, and the mega form's in the mega form`);
      const keys = mergeIn === 3 ? ['p1', 'p2', 'p3', 'mega p3'] : ['p1', 'mega p1', 'mega p2', 'mega p3'];
      ok(keys.every((k) => F.by[k] && F.by[k][0] >= 100), `${boss}, merged in phase ${mergeIn}: at least 5 s sampled in each of ${keys.join(', ')} (${JSON.stringify(F.by)})`);
      for (const [key, [n, e]] of Object.entries(F.by)) { exposed += e; seen.push(`${mergeIn === 3 ? '' : 'merged in p1: '}${key} ${e}/${n}`); }
    }
    if (exposed === 0) never.push(boss);
    ok(ALWAYS_OPEN.has(boss) ? exposed === 0 : exposed > 0, `${boss}: exposed at ${exposed} of its 50 ms samples (${seen.join('; ')})`);
  }
  eq([...ALWAYS_OPEN].sort(), never.sort(), 'ALWAYS_OPEN names exactly the bosses whose weak spot is never exposed');
});

t.run();
