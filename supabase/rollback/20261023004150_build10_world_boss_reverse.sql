-- Reverses supabase/migrations/20261023004150_build10_world_boss.sql (World
-- Boss design, revision 3, section 13.5): it takes away exactly what that
-- migration made, the three World Boss tables, the four push_subscriptions
-- columns and their index, and nothing else.
--
-- RUN ONLY ON THE OWNER'S INSTRUCTION. This is not a migration, and it sits
-- outside supabase/migrations/ so that nothing ever runs it as one. It is
-- applied BY HAND, through the Supabase connector, only when the owner says
-- so, and only after a complete, verified backup of the database (design 7.8).
-- Turning the World Boss off needs none of it, and reverting its code needs
-- only its delete, run on its own first: the tables can stay where they are,
-- and there they are harmless (design 13.5).
--
-- THE WORLD BOSS DATA IS LOST WHEN THIS RUNS. Dropping the three tables
-- deletes every World Boss event, every player's results and every player's
-- record: the Service record's World Boss counters, daily streaks, arena
-- badges and achievements. Dropping the four columns deletes every device's
-- World Boss alerts switch, its Quiet at night choice and its time zone. Only
-- the backup taken first can bring any of it back.
--
-- WHY THE nudges = false DELETE COMES FIRST. A device whose player turned
-- nudges off and kept only World Boss alerts has a row with nudges = false. A
-- reverted server ignores that column, so without this delete those devices
-- would start getting turn nudges and squad invites again, which their players
-- turned off (design 13.5). Deleting their rows leaves the server no address
-- for those devices, so it sends them nothing, the nearest thing to what their
-- players chose once World Boss alerts no longer exist. It must come before
-- the column is dropped, because after that nothing can tell those rows from
-- the rest.
--
-- LOCK_TIMEOUT first, for the migration's reason, and here it guards more than
-- push_subscriptions. The delete, the DROP INDEX and the ALTER lock
-- push_subscriptions, the last two with an ACCESS EXCLUSIVE lock that is held
-- to COMMIT. Dropping world_boss_results and world_boss_records also takes an
-- ACCESS EXCLUSIVE lock on auth.users and on name_reservations, because their
-- foreign keys' triggers live on those two tables (measured on PostgreSQL 17
-- on 2026-10-23). If a query is still running on any of them when the
-- statement arrives, it waits, and every turn nudge, sign-in and name claim
-- that arrives after it queues behind it. Five seconds makes it FAIL FAST
-- instead: the transaction rolls back whole, the delete included, nothing is
-- changed, and the answer is to run it again in a quieter moment. The drops
-- come last, so the locks on auth.users and name_reservations are held for the
-- shortest time.
--
-- RUNNING THIS TWICE, or against a database the migration never reached,
-- fails on the delete (there is no nudges column) and rolls back whole,
-- leaving the database as it was: there is no `if exists` anywhere below, for
-- the migration's own reason (a version with it would half-apply against a
-- schema that had drifted and report success).
--
-- PROVEN by tools/backup/migration-roundtrip.sh, which test/run-all.sh runs:
-- on a throwaway cluster, the public schema after the migration and then this
-- script is the public schema before the migration, line for line; the rows
-- that were there before survive; and a nudges = false row is gone.
begin;

set local lock_timeout = '5s';

-- Before anything is dropped (see WHY THE nudges = false DELETE COMES FIRST).
delete from public.push_subscriptions where nudges = false;

-- ---- push_subscriptions: back to its build 9 shape ------------------------
drop index public.push_subscriptions_wb_alerts_idx;

alter table public.push_subscriptions
  drop column nudges,
  drop column wb_alerts,
  drop column tz,
  drop column quiet;

-- ---- The three tables, the events last: each result points at its event ---
drop table public.world_boss_results;
drop table public.world_boss_records;
drop table public.world_boss_events;

-- Closes the `begin;` at the head of the file: all of it or none of it.
commit;
