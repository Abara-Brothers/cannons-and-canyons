// World Boss fight clock and server time (spec 6.14, 2.4, 6.8; Plan C, task C1).
//
// Why the client never trusts its own clock: up to 50 players share one
// arena, and each of them must see the same fight at the same moment. A
// phone's clock can be seconds or minutes off the server's, and the time a
// frame takes to arrive changes from one frame to the next, so a fight run on
// the device's own clock, or on the moment each frame happened to land, would
// put a shell, a warning marker, the 10:00 clock, the mega merge and the
// finale at a different moment on every screen. Every one of those runs on
// server time instead: ClockSync turns ping/pong round trips into an offset
// (the sample with the lowest round trip of the last 8 sets it, because the
// shortest trip leaves the least room for error), and now() converts a client
// time into the server's.
//
// The 10:00 clock holds through the merge and then runs on without a jump, and
// the FIRE ring runs to the cdUntil the server set when it accepted the shot,
// so the ring closes when the server will take the next one.
//
// What this file must never do: read a clock itself (no Date.now(), no
// performance.now()); every time is passed in by the caller, so there is one
// source of client time and every rule here can be tested on fixed numbers.
// It never touches the page, the game's state or the network.
//
// Browser-safe (house rule 6): no Node builtins, no bare imports.

import { COOLDOWN_MS } from './wb-const.js';

// The plan's window: the best of the last 8 samples. One ping every 10 s makes
// that the last 80 s, short enough to follow a clock that drifts.
const SAMPLES = 8;

export class ClockSync {
  constructor() {
    this.samples = [];
    this.best = null;
  }

  // sentClientMs: the client time the ping left; serverNowMs: the server's
  // time in the pong; recvClientMs: the client time the pong arrived. The
  // server's time is taken to sit at the midpoint of the round trip.
  sample(sentClientMs, serverNowMs, recvClientMs) {
    const rtt = recvClientMs - sentClientMs;
    // A round trip below zero cannot happen on a steady clock. If the client's
    // clock steps back mid-ping, such a sample would read as the best of all
    // and hold a wrong offset for the next eight pongs, so it is no sample.
    if (!Number.isFinite(rtt) || !Number.isFinite(serverNowMs) || rtt < 0) return;
    this.samples.push({ rtt, offset: serverNowMs - (sentClientMs + recvClientMs) / 2 });
    if (this.samples.length > SAMPLES) this.samples.shift();
    // A tie goes to the newer sample (<=): the fresher reading of a clock that
    // drifts.
    let best = null;
    for (const s of this.samples) if (!best || s.rtt <= best.rtt) best = s;
    this.best = best;
  }

  // Server time minus client time, in ms; 0 before any sample.
  offset() { return this.best ? this.best.offset : 0; }

  // The round trip of the sample that sets the offset; before any sample the
  // round trip is unknown, so it compares as worse than any real one.
  rtt() { return this.best ? this.best.rtt : Infinity; }

  now(clientMs) { return clientMs + this.offset(); }
}

// clock = {endsAt, pause: {at, ms} | null}, server ms. endsAt already holds
// the whole merge pause, so the time left on the clock leaves the pause out
// before it starts, holds through [at, at + ms), and runs on from the same
// number after it: no jump on either side of the merge, even when the mega
// frame is read a moment before its own start. left is in seconds, never
// below 0.
export function fightClock(clock, serverNow) {
  const p = clock.pause;
  let ms = clock.endsAt - serverNow;
  let paused = false;
  if (p) {
    if (serverNow < p.at) ms = clock.endsAt - p.ms - serverNow;
    else if (serverNow < p.at + p.ms) { ms = clock.endsAt - p.ms - p.at; paused = true; }
  }
  return { left: Math.max(0, ms / 1000), paused };
}

// The FIRE ring: frac is the part of the 5 s reload already gone (0..1),
// secs the whole seconds left rounded up (the number on the cap), ready when
// none are left. The server may set cdUntil up to 5.3 s ahead (its 300 ms
// tolerance, spec 5.6) and a new pong can move the offset, so the ring and
// the cap are both held to one reload: an empty ring under a 5. A cdUntil the
// client cannot read counts as ready, because the server is the judge: it
// refuses an early shot and its reply puts the ring right (6.14).
export function cooldownAt(cdUntil, serverNow) {
  const left = cdUntil - serverNow;
  const ms = left > 0 ? Math.min(COOLDOWN_MS, left) : 0;
  return { frac: (COOLDOWN_MS - ms) / COOLDOWN_MS, secs: Math.ceil(ms / 1000), ready: ms === 0 };
}

// Whole seconds, floored; anything below zero or unreadable shows as zero.
const whole = (s) => Math.max(0, Math.floor(s) || 0);
const two = (n) => String(n).padStart(2, '0');

export function mmss(s) {
  const v = whole(s);
  return two(Math.floor(v / 60)) + ':' + two(v % 60);
}

export function hhmmss(s) {
  const v = whole(s);
  return two(Math.floor(v / 3600)) + ':' + two(Math.floor(v / 60) % 60) + ':' + two(v % 60);
}
