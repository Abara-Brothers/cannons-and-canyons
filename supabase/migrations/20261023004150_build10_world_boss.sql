-- Build 10 (owner, 2026-10-21; World Boss design, revision 3, section 7): the
-- daily World Boss's three server-only tables, and four columns on
-- push_subscriptions for its alerts.
--
-- NOT APPLIED. This file is the tracked record of exactly what must run
-- against project onacdpaxcqdfxikxiecy (ap-southeast-1), BY HAND, after the
-- owner approves it, through the Supabase connector's apply_migration (which
-- records it in the project's ledger), and only after a complete, verified
-- backup of the database (design 7.8). The game server ships BEFORE this and
-- runs safely without it (design 7.6): until its zero-row reads find these
-- tables and the new columns, /health reads worldBoss.state
-- 'migration_missing', nothing is scheduled and no alert is sent, the World
-- Boss timer, its bell and the World Boss alerts row stay hidden, and every
-- push read and write works exactly as it does today (the turn nudge's read
-- asks for `nudges` only once the probe has seen the column). Within sixty
-- seconds of this being applied, with no restart, the server finds them and
-- schedules the first World Boss (design 5.3: at least 30 minutes away).
--
-- WHAT THE OWNER IS APPROVING, in full:
--   1. Three NEW tables, each with RLS on and no policies: no client can read
--      or write them; only the game server's secret key can. Nothing in the
--      game's web code calls them (house rule 26).
--        public.world_boss_events: one row per Brisbane day. The day's spawn
--          time and its secret level (the boss and the arena follow from it),
--          the event's state, when its alerts were sent, which server process
--          is running it, how many arenas it opened and its most players at
--          once. While a fight is live the row also holds a recovery snapshot
--          (with the names players were shown under), and at its end the
--          final results not yet saved. Both are emptied once they are no
--          longer needed, and the server's sweep (at boot and once a day)
--          empties any left behind after 24 hours, so an event that is over
--          keeps no personal data.
--        public.world_boss_results: one row per player per arena per event,
--          written only by the game server when that arena's fight ends: the
--          level, whether the boss went mega, defeated or escaped, damage and
--          share, kill credit, final blow, shots, hits, weak-spot hits,
--          volleys, minions downed, times destroyed, seconds in the fight,
--          rank and players. No names.
--        public.world_boss_records: one row per player: the Service record's
--          counters, best damage, daily streak, arena badge and achievements,
--          the newest event folded in, and, for a guest account that signs
--          out to sign in to another account, a one-time carry key (the
--          SHA-256 of a random key, never the key itself, for ten minutes).
--      A player's results and record belong to their account or, for a player
--      who has no account yet, to their name reservation, and go with it:
--      deleting the account (/account/delete, unchanged) or the reservation
--      (the daily sweep of a guest name unused for 90 days) deletes them.
--   2. Four NEW columns on the existing public.push_subscriptions (one row per
--      device that allowed notifications):
--        nudges     the device wants turn nudges and squad invites. Defaults
--                   to true, because every existing row was made for them.
--        wb_alerts  the device wants World Boss alerts. Defaults to false: no
--                   device gets one until its player turns them on.
--        tz         the phone's time zone (an IANA name such as
--                   Australia/Brisbane), for Quiet at night; null is unknown
--                   and is read as Australia/Brisbane.
--        quiet      the device's "Quiet at night (22:00-08:00)" choice,
--                   on by default (answer 60).
--      and one index of the devices that want World Boss alerts. Every
--      existing row reads nudges true, wb_alerts false, tz null and quiet true,
--      so every device keeps getting exactly what it gets today.
--   3. Nothing else: no existing table, column, grant or row is changed, no
--      data is copied in, and no policy, trigger or function is made.
--
-- WHY SERVICE-KEY ONLY (RLS on, no policies), the shape push_subscriptions,
-- match_results and name_reservations already have: the events table holds
-- the next spawn's level, a secret until the spawn (design 2.2, house rule
-- 28), and the results and records are what the Service record, the arena
-- badge and the achievements are built from, so a client that could write a
-- row could hand itself a kill. Every World Boss read and write is the game
-- server's own, with the secret key.
--
-- EVERY COLUMN IS DESIGN 7.2's, as written: its type, its checks, and NOT NULL
-- and a default exactly where 7.2 gives them. A column 7.2 gives no NOT NULL
-- has none here.
--
-- THE RESULTS' TWO UNIQUE KEYS ARE CONSTRAINTS, NOT PARTIAL INDEXES. The
-- design writes them as (event_id, arena, user_id) where user_id is not null,
-- and (event_id, arena, reservation_id) where reservation_id is not null. A
-- plain unique constraint admits exactly the same rows, because a row whose
-- user_id is null never equals another on that key (nulls are distinct), and
-- it is the only one of the two that an INSERT ... ON CONFLICT (event_id,
-- arena, user_id) DO NOTHING can name. PostgREST's on_conflict sends the
-- columns and no predicate, and against the partial index PostgreSQL refuses
-- that statement outright (42P10, measured on PostgreSQL 17 on 2026-10-23).
-- The retry that design 7.3 makes harmless with these keys would then fail
-- every time, and the event would stay 'finishing' with the deploy freeze on.
-- The lookups by player keep the partial indexes the design names.
--
-- RUNNING THIS TWICE fails on the first CREATE TABLE and rolls back whole,
-- leaving the database as it was: there is no `if not exists` anywhere below,
-- for the phase 6 file's reason (a version with it would half-apply against a
-- schema that had drifted and report success).
--
-- LOCK_TIMEOUT first, for the phase 6 file's reason. The ALTER on
-- push_subscriptions takes an ACCESS EXCLUSIVE lock that is held to COMMIT.
-- If a query is still running on that table when the ALTER arrives, the ALTER
-- waits, and every turn nudge's read and every device's subscribe that
-- arrives after it queues behind it. The foreign keys take SHARE ROW
-- EXCLUSIVE locks on auth.users and name_reservations, so a sign-in or a name
-- claim would queue the same way. Five seconds makes it FAIL FAST instead:
-- the transaction rolls back whole, nothing is applied, and the answer is to
-- run it again in a quieter moment. The ALTER comes last for the same reason:
-- the exclusive lock it takes is then held for the shortest time.
begin;

set local lock_timeout = '5s';

-- ---- The events: one row per Brisbane day (design 5.3, 5.5) ----------------
create table public.world_boss_events (
  id bigint generated always as identity primary key,
  day date not null unique,
  spawn_at timestamptz not null,
  level smallint not null check (level between 1 and 5),
  state text not null default 'scheduled'
    check (state in ('scheduled', 'live', 'finishing', 'ended', 'missed', 'cancelled')),
  started_at timestamptz,
  ended_at timestamptz,
  alert_sent_at timestamptz,
  mega_alert_sent_at timestamptz,
  moved_at timestamptz,
  owner_boot text check (owner_boot is null or char_length(owner_boot) between 8 and 40),
  snapshot jsonb check (snapshot is null or pg_column_size(snapshot) <= 65536),
  snapshot_at timestamptz,
  pending jsonb check (pending is null or pg_column_size(pending) <= 65536),
  pending_at timestamptz,
  arenas smallint default 0 check (arenas between 0 and 6),
  peak_players smallint default 0 check (peak_players between 0 and 300),
  created_at timestamptz default now()
);

comment on table public.world_boss_events is
  'The daily World Boss (build 10): one row per Australia/Brisbane calendar day, holding that day''s published spawn time, its secret level and the event''s state. Service-key only (RLS, no policies): the level is a secret until the spawn, and no client may read or write a row. A row is kept after its event with no personal data: snapshot and pending are emptied once they are no longer needed, and the game server''s sweep (at boot and once a day) empties any left for more than 24 hours.';

comment on column public.world_boss_events.id is
  'The event''s id, named by its results rows and by a record''s last_event_id.';

comment on column public.world_boss_events.day is
  'The Australia/Brisbane calendar day (UTC+10, no daylight saving) the event belongs to. UNIQUE: one event a day. The game server inserts a day with on conflict (day) do nothing and reads it back, so two server processes making the same day both keep the row that won.';

comment on column public.world_boss_events.spawn_at is
  'The published spawn time, at least 8 hours after the previous spawn. It never moves on its own; only a developer may move it, and only until its 5-minute alert has been sent.';

comment on column public.world_boss_events.level is
  'The boss level, 1 to 5, drawn when the row is made (weights 30/25/20/15/10). The boss and its arena follow from it. A secret until the spawn: no frame and no /health field carries it before then (house rule 28).';

comment on column public.world_boss_events.state is
  'scheduled; live (from the spawn); finishing (every arena has ended and the results and records are still being written; the deploy freeze holds); ended (every write confirmed); missed (the server was back more than 10 minutes after spawn_at); cancelled (a developer ended the live event).';

comment on column public.world_boss_events.started_at is
  'When the event went live.';

comment on column public.world_boss_events.ended_at is
  'When the event ended.';

comment on column public.world_boss_events.alert_sent_at is
  'When the 5-minute alert was claimed: a conditional update on a null value, so two server processes can never both send it.';

comment on column public.world_boss_events.mega_alert_sent_at is
  'When the mega alert was claimed, the same way as alert_sent_at.';

comment on column public.world_boss_events.moved_at is
  'When a developer moved this event''s spawn; null when it was never moved.';

comment on column public.world_boss_events.owner_boot is
  'The lease: the boot id (8 to 40 characters) of the game server process running the live event. Null when released. Another process takes the event over only when this is null or snapshot_at is more than 20 seconds old, with a conditional update.';

comment on column public.world_boss_events.snapshot is
  'The live event''s state for recovery after a restart, written every 5 seconds, with the names its players were shown under. At most 64 KB. Null when the event is not live, and emptied by the sweep once snapshot_at is more than 24 hours old.';

comment on column public.world_boss_events.snapshot_at is
  'When snapshot was last written: the freshness of the lease.';

comment on column public.world_boss_events.pending is
  'The final results not yet saved, kept until every write is confirmed and then emptied. Never kept past 24 hours: the sweep empties it 24 hours after pending_at. At most 64 KB.';

comment on column public.world_boss_events.pending_at is
  'When pending was set.';

comment on column public.world_boss_events.arenas is
  'How many arenas the event opened, 0 to 6.';

comment on column public.world_boss_events.peak_players is
  'The most players in the event at once, all its arenas together, 0 to 300.';

comment on column public.world_boss_events.created_at is
  'When the row was made.';

alter table public.world_boss_events enable row level security;

-- The scheduler's question: the events in a state, by spawn time.
create index world_boss_events_state_spawn_at_idx on public.world_boss_events (state, spawn_at);

-- ---- The results: one row per player per arena per event (design 7.3) ------
create table public.world_boss_results (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.world_boss_events (id) on delete cascade,
  arena smallint check (arena between 1 and 6),
  user_id uuid references auth.users (id) on delete cascade,
  reservation_id bigint references public.name_reservations (id) on delete cascade,
  level smallint check (level between 1 and 5),
  mega boolean not null,
  outcome text check (outcome in ('defeated', 'escaped')),
  damage integer check (damage between 0 and 100000000),
  share_bp smallint check (share_bp between 0 and 10000),
  kill_credit boolean not null,
  final_blow boolean not null,
  shots integer not null default 0 check (shots between 0 and 100000),
  hits integer not null default 0 check (hits between 0 and 100000),
  weak_hits integer not null default 0 check (weak_hits between 0 and 100000),
  volleys integer not null default 0 check (volleys between 0 and 100000),
  minions integer not null default 0 check (minions between 0 and 100000),
  deaths integer not null default 0 check (deaths between 0 and 100000),
  seconds_in smallint check (seconds_in between 0 and 1200),
  rank smallint check (rank between 1 and 50),
  players smallint check (players between 1 and 50),
  created_at timestamptz default now(),
  -- Exactly one holder, as in name_reservations: an account, or a name
  -- reservation for a player with no account yet. A row with none belongs to
  -- nobody and would outlive every deletion; a row with both would count one
  -- fight twice when the reservation moves to the account.
  check (num_nonnulls(user_id, reservation_id) = 1),
  -- One row per holder per arena per event, so a retried write is harmless.
  -- Constraints rather than the partial indexes of the design's wording; the
  -- header says why.
  constraint world_boss_results_event_arena_user_key unique (event_id, arena, user_id),
  constraint world_boss_results_event_arena_reservation_key unique (event_id, arena, reservation_id)
);

comment on table public.world_boss_results is
  'One row per player per arena per World Boss event: the per-fight ledger, written by the game server when that arena''s fight ends, never asserted by a client. Service-key only (RLS, no policies). Keyed to the player''s account (user_id) or, for a player with no account yet, to their name reservation (reservation_id), and deleted with it. Names are not stored here.';

comment on column public.world_boss_results.id is
  'The row''s id.';

comment on column public.world_boss_results.event_id is
  'The World Boss event the fight belonged to. Deleted with it.';

comment on column public.world_boss_results.arena is
  'Which of the event''s arenas, 1 to 6. Each arena is a fight of its own.';

comment on column public.world_boss_results.user_id is
  'The player''s account (anonymous or linked); null when the row is keyed to a name reservation. Cascades with account deletion.';

comment on column public.world_boss_results.reservation_id is
  'The player''s name reservation, for a player with no account yet; null when the row is keyed to an account. Moved to the account when the player gets one. Deleted with the reservation.';

comment on column public.world_boss_results.level is
  'The boss level fought, 1 to 5.';

comment on column public.world_boss_results.mega is
  'True when the boss in this arena merged into its mega form.';

comment on column public.world_boss_results.outcome is
  'defeated (the boss fell) or escaped (the clock ran out first).';

comment on column public.world_boss_results.damage is
  'The damage the player dealt in this arena, a whole number, 0 to 100,000,000. The final blow''s overkill is not counted.';

comment on column public.world_boss_results.share_bp is
  'The player''s share of the boss''s health removed, in hundredths of a percent, 0 to 10,000. The shares of an arena add up to 100% at a defeat.';

comment on column public.world_boss_results.kill_credit is
  'True when the boss was defeated and the player''s share was at least 1%.';

comment on column public.world_boss_results.final_blow is
  'True when the player''s shot took the boss''s last health.';

comment on column public.world_boss_results.shots is
  'Shots the player fired in this arena, 0 to 100,000.';

comment on column public.world_boss_results.hits is
  'Hits on the boss, 0 to 100,000.';

comment on column public.world_boss_results.weak_hits is
  'Hits on the weak spot (double damage), 0 to 100,000.';

comment on column public.world_boss_results.volleys is
  'Volleys the player was part of (3 or more different players on the weak spot within 1 second), 0 to 100,000.';

comment on column public.world_boss_results.minions is
  'Minions the player downed, 0 to 100,000.';

comment on column public.world_boss_results.deaths is
  'Times the player''s tank was destroyed, 0 to 100,000.';

comment on column public.world_boss_results.seconds_in is
  'Seconds the player spent in the fight, 0 to 1,200.';

comment on column public.world_boss_results.rank is
  'The player''s place in this arena by damage dealt, 1 to 50.';

comment on column public.world_boss_results.players is
  'Players in this arena, 1 to 50.';

comment on column public.world_boss_results.created_at is
  'When the row was written.';

alter table public.world_boss_results enable row level security;

-- The lookups by player: a player's fights, the guest move to an account, and
-- the cascades from auth.users and name_reservations. Partial, because each
-- key is null on the rows that belong to the other.
create index world_boss_results_user_id_idx on public.world_boss_results (user_id) where user_id is not null;
create index world_boss_results_reservation_id_idx on public.world_boss_results (reservation_id) where reservation_id is not null;

-- ---- The records: one row per player (design 2.13, 2.14, 7.3, 7.4) ---------
create table public.world_boss_records (
  id bigint generated always as identity primary key,
  user_id uuid unique references auth.users (id) on delete cascade,
  reservation_id bigint unique references public.name_reservations (id) on delete cascade,
  joined integer default 0,
  kills integer default 0,
  kills_l1 integer default 0,
  kills_l2 integer default 0,
  kills_l3 integer default 0,
  kills_l4 integer default 0,
  kills_l5 integer default 0,
  mega_kills integer default 0,
  final_blows integer default 0,
  best_damage integer default 0,
  weak_hits integer default 0,
  volleys integer default 0,
  minions integer default 0,
  streak smallint default 0,
  best_streak smallint default 0,
  last_day date,
  best_level smallint default 0 check (best_level between 0 and 5),
  achievements jsonb check (achievements is null
    or (jsonb_typeof(achievements) = 'object' and pg_column_size(achievements) <= 2048)),
  last_event_id bigint,
  carry_hash text,
  carry_until timestamptz,
  updated_at timestamptz default now(),
  -- Exactly one holder, for the results' reason.
  check (num_nonnulls(user_id, reservation_id) = 1)
);

comment on table public.world_boss_records is
  'One row per player: the World Boss part of the Service record, the arena badge, the daily streak and the World Boss achievements (kills are kept for future skins). Folded by the game server from the results rows once per event per player, never asserted by a client. Service-key only (RLS, no policies). Keyed to the player''s account (user_id) or, for a player with no account yet, to their name reservation (reservation_id), and deleted with it.';

comment on column public.world_boss_records.id is
  'The row''s id.';

comment on column public.world_boss_records.user_id is
  'The player''s account (anonymous or linked); null when the record is keyed to a name reservation. UNIQUE: one record per account. Cascades with account deletion.';

comment on column public.world_boss_records.reservation_id is
  'The player''s name reservation, for a player with no account yet; null when the record is keyed to an account. UNIQUE: one record per reservation. Folded into the account''s record and deleted when the player gets one. Deleted with the reservation.';

comment on column public.world_boss_records.joined is
  'Days on which the player joined a World Boss.';

comment on column public.world_boss_records.kills is
  'Defeats with kill credit, every level (one per arena).';

comment on column public.world_boss_records.kills_l1 is
  'Defeats with kill credit of a Level 1 boss.';

comment on column public.world_boss_records.kills_l2 is
  'Defeats with kill credit of a Level 2 boss.';

comment on column public.world_boss_records.kills_l3 is
  'Defeats with kill credit of a Level 3 boss.';

comment on column public.world_boss_records.kills_l4 is
  'Defeats with kill credit of a Level 4 boss.';

comment on column public.world_boss_records.kills_l5 is
  'Defeats with kill credit of a Level 5 boss.';

comment on column public.world_boss_records.mega_kills is
  'Defeats with kill credit of a boss in its mega form.';

comment on column public.world_boss_records.final_blows is
  'Final blows landed.';

comment on column public.world_boss_records.best_damage is
  'The most damage the player dealt in one fight.';

comment on column public.world_boss_records.weak_hits is
  'Hits on a weak spot, every fight together.';

comment on column public.world_boss_records.volleys is
  'Volleys the player was part of, every fight together.';

comment on column public.world_boss_records.minions is
  'Minions the player downed, every fight together.';

comment on column public.world_boss_records.streak is
  'The daily streak: consecutive Brisbane days on which the player joined that day''s World Boss. A day with no fight to join does not break it.';

comment on column public.world_boss_records.best_streak is
  'The longest daily streak the player has had.';

comment on column public.world_boss_records.last_day is
  'The Brisbane day of the last event the player joined: the event''s day, not the day it ended.';

comment on column public.world_boss_records.best_level is
  'The arena badge: the highest level the player has defeated with kill credit, 1 to 5; 0 for none. Shown only in the player''s own Service record.';

comment on column public.world_boss_records.achievements is
  'The World Boss achievements earned, as a JSON object of {achievement id: ISO time first earned}. At most 2 KB.';

comment on column public.world_boss_records.last_event_id is
  'The newest event folded into this record. Folding is skipped for any event id not above it, so a retry or a restart in the middle of the writes never counts a fight twice.';

comment on column public.world_boss_records.carry_hash is
  'A guest account''s one-time carry key, as the SHA-256 (hex) of a random key the game server gave the device just before it signed out to sign in to another account. The key itself is never stored. It works once, only into a different linked account, until carry_until. Null otherwise, as carry_until is.';

comment on column public.world_boss_records.carry_until is
  'When the carry key stops working, 10 minutes after it was made. Null when there is no carry key.';

comment on column public.world_boss_records.updated_at is
  'When the row was made. No trigger moves it: a write that should record its time sets it.';

alter table public.world_boss_records enable row level security;

-- ---- push_subscriptions: the two switches and Quiet at night (design 8) ----
-- Last, so the ACCESS EXCLUSIVE lock this takes is held for the shortest time
-- (see LOCK_TIMEOUT above). Every default is a constant, so no row is
-- rewritten: existing rows simply read the defaults.
alter table public.push_subscriptions
  add column nudges boolean not null default true,
  add column wb_alerts boolean not null default false,
  add column tz text null check (tz ~ '^[A-Za-z0-9_+/-]{3,64}$'),
  add column quiet boolean not null default true;

comment on column public.push_subscriptions.nudges is
  'True when this device wants turn nudges and squad invites from friends. Defaults to true: every row made before this column was made for them. The game server asks for it in its nudge read only once it has seen the column.';

comment on column public.push_subscriptions.wb_alerts is
  'True when this device wants World Boss alerts. Defaults to false: off until the player turns them on.';

comment on column public.push_subscriptions.tz is
  'The phone''s time zone, an IANA name such as Australia/Brisbane (3 to 64 characters of letters, digits and _ + / -), for Quiet at night. Null is unknown and is read as Australia/Brisbane.';

comment on column public.push_subscriptions.quiet is
  'The device''s "Quiet at night (22:00-08:00)" choice: while it is on, no World Boss alert reaches the device from 22:00 to 07:59 in the phone''s own time zone (tz), a developer''s test alert excepted. On by default (answer 60).';

-- The alert sender's question: the devices that want World Boss alerts.
create index push_subscriptions_wb_alerts_idx on public.push_subscriptions (user_id) where wb_alerts;

-- Closes the `begin;` at the head of the file: all of it or none of it.
commit;
