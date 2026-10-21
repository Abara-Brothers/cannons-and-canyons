# Restore runbook — Cannons & Canyons

> Written after the **2026-08-14 restore drill**, which actually ran: the schema
> was rebuilt from the tracked migrations into an isolated schema, the live data
> was reloaded into it, and the fingerprints matched the originals exactly.
> Everything below is what that drill established, not what ought to work.

## What protects this data today

| | |
|---|---|
| Automatic daily backups | **NONE.** Confirmed 2026-08-15: this project is on the **FREE** plan |
| Point-in-time recovery | **NONE.** Paid add-on, Pro and above only |
| What we rely on | `tools/backup/backup-auto.sh`: a weekly backup, taken by an hourly check while the Mac is in use |

> **Confirmed 2026-08-15, and it was worse than this page assumed.** The plan is
> **free**, so there are no automatic backups and no PITR — and on the same day
> it emerged that `backup.sh` **had never been run**: there was no `backups/`
> directory, and the Supabase CLI was not installed, so it could not have run.
> The sentence that used to sit here — "`backup.sh` is the only thing standing
> between a mistake and permanent loss" — was true, and nothing was standing
> there. A backup procedure nobody runs is not a backup procedure.
>
> `backup-auto.sh` + `install-schedule.sh` now make it unattended, and both
> scripts **refuse loudly** rather than scheduling something that would fail
> silently every week. The dumps are still LOCAL — that covers a bad migration
> or a mistaken delete, not a lost laptop.
>
> **When it runs (changed 2026-10-21).** A launchd job checks **every hour**
> (`backup-auto.sh --if-due`) and backs up only when the newest complete backup
> is at least **7 days** old (or there is none) **and the Mac is in use** — a
> keyboard or mouse touched within the last 15 minutes, and macOS itself
> reporting somebody at the Mac (`pmset -g useractivity`), which a dark wake
> does not. Otherwise the check
> exits without a word: nothing is logged and no alarm is raised. The dump runs
> under `caffeinate -i`, so the Mac cannot idle-sleep part way through it, and
> a backup run by hand (`bash tools/backup/backup-auto.sh`, no argument) is
> never gated. The reason: until then the job ran at a fixed slot, Sundays
> 10:00, and launchd runs a missed slot at the next wake. On 2026-10-18 that
> wake was a two-second "dark wake" (the Mac doing housekeeping while asleep);
> the Mac slept again within seconds, and every attempt's connection to the
> pooler died with it (`server closed the connection unexpectedly`, then
> `Operation timed out`) — no backup from 2026-10-04 until the fix. A laptop is
> reliably awake when someone is using it, not at an hour on a calendar.
>
> **Setup is one command, and you never edit a connection string:**
>
> ```bash
> bash tools/backup/setup-credential.sh
> ```
>
> It takes the dashboard's URI pasted **unedited** (the password field in it is
> parsed out and thrown away) and then the password on its own, through macOS's
> hidden prompt. Host, port, user and database — none of them secret — go to
> `tools/backup/db.conf`; the password goes to the Keychain, and reaches
> `pg_dump` through `PGPASSWORD`. It is never in a file, an argument, `ps`, or
> shell history, and because it is not part of a URI it needs no percent-encoding.
>
> That design is the direct result of 2026-08-17: the previous instructions had a
> human splice the password into the URI by hand, which produced a value with the
> dashboard's square brackets still around it. `psql` rejected it **by quoting the
> password field back into the terminal**, and the credential had to be rotated.
> The editing step was the defect, so it no longer exists.

## How you find out it is failing

> **Added 2026-09-21, after a month of silent failure.** Three of the four
> scheduled runs from 2026-08-30 onward produced no usable backup, and the
> fourth — 2026-09-13 — logged `done (8 kept)` over a **zero-byte `roles.sql`**.
> Every one of those failures was a transient dropped connection to the pooler,
> not a misconfiguration. The only trace was a line in `backups/backup.log`,
> which is a file nobody reads, because the entire point of a scheduled job is
> that you stop thinking about it. It was found by hand, 29 days after the last
> backup that was actually complete.

Three things changed, and only the third is something you will ever see:

1. **A dropped connection is retried.** Four attempts, waiting 15s, 60s then
   180s. The *whole* dump is retried, never a partial one.
2. **A partial backup is a failure.** All three files — `roles.sql`,
   `auth.sql`, `public.sql` — must exist and be non-empty, and the row counts
   must come back from a live connection, or the run fails. Nothing is ever
   written into a directory with a backup's name: each attempt dumps into
   `.incomplete-<stamp>/`, which is renamed into place only when it is
   complete. **A failed run leaves no directory behind at all.**
3. **A failure is put on your screen**, not in a log: a critical alert window,
   a Notification Center entry, and a file —

   ```
   backups/BACKUP-IS-FAILING.txt
   ```

   That file is the alarm, and it is the part that matters. While it exists,
   **every** run raises the alarm again — including a run that *succeeds*,
   which tells you how long the gap was before clearing it. An alert you
   missed comes back at the next hourly check once a backup is due and the Mac
   is in use, and every hour after that. Only a complete backup restarts the 7
   days, so after a failed weekly backup that is the very next such check.

   **It clears only when a complete backup succeeds.** Deleting it by hand
   removes the warning, not the problem.

If you see that alarm, run one by hand and read why:

```bash
bash tools/backup/backup-auto.sh
```

### Prove the alarm still works

It is failure-path code, so it is worth making it fail on purpose. This uses a
host that cannot resolve, writes into a scratch directory, and captures what
would have been shown instead of putting a window on your screen:

```bash
d=$(mktemp -d); printf 'PGHOST=unreachable.invalid
PGPORT=5432
PGUSER=postgres.x
PGDATABASE=postgres
' > "$d/conf"
CC_BACKUP_CONF="$d/conf" CC_BACKUP_DIR="$d/b" CC_ALERT_SINK="$d/alert" CC_BACKUP_ATTEMPTS=2 CC_BACKUP_BACKOFF=1 bash tools/backup/backup-auto.sh; echo "exit=$?"
cat "$d/alert"; ls -A "$d/b"
```

Expect: two attempts, `exit=1`, the alert text, and **no stamped directory** in
`$d/b` — only the marker file. The `CC_*` variables above exist for this drill
and for the suite; never set them in normal use.

## Is this backup restorable? Run the drill and find out

```bash
bash tools/backup/restore-drill.sh          # newest backup; add a path for a specific one
```

It builds a throwaway PostgreSQL 17 cluster on port 55432, replays **exactly the
Case 2 sequence below** into it, and tears the cluster down afterwards. Nothing
touches production but one read (the `auth` schema DDL, standing in for what
Supabase creates automatically in a new project — our migrations do not create
`auth` and cannot).

**Result, 2026-08-18, against backup `20260818T052216Z`: PASSED.**

| Check | Result |
|---|---|
| roles → auth DDL → migrations → auth.sql → public.sql | all loaded |
| Row counts vs production | `auth.users` 16/16, `profiles` 14/14 |
| **Content** md5 of `auth.users` (id, role, email, created_at, is_anonymous) | **identical** |
| **Content** md5 of `profiles` (id, callsign, **progression**, version, created_at) | **identical** |
| `profiles` with no matching `auth.users` row — *the 2026-08-14 failure* | **0** |

The content hashes matter more than the counts: a restore can produce the right
number of rows and the wrong data in every one of them. The `progression` column
is in that hash, so **the actual game careers are verified, not just the account
shells**.

### Two things the drill will show you that are NOT faults

**`roles.sql` reports ~23 errors, and that is expected.** They are all
`already exists`, `permission denied to alter role`, and `permission denied to
grant privileges as role "supabase_admin"`. Supabase manages its own roles: they
exist before you restore, and the login you restore with is not `supabase_admin`.
The same refusals will appear against a real fresh Supabase project. The drill
classifies them and fails on anything else. **Do not "fix" them, and do not let
them stop you mid-restore** — the data steps after them are what matter.

**Timestamps must be compared in one timezone.** Supabase runs `UTC`; a local
cluster inherits the Mac's zone, so the same instant renders `+00` there and
`+10` here and every content hash differs for a reason that has nothing to do
with the backup. The drill exports `PGTZ=UTC` for both sides. This cost a
false failure before it was pinned.

## Getting a copy OFF this machine

The local dumps cover a bad migration or a mistaken delete. They do not cover a
lost, stolen or dead laptop — the disk holding the database copy is the same
disk holding the only copy of the copy.

```bash
bash tools/backup/offsite.sh                  # encrypt the newest backup
bash tools/backup/offsite.sh --verify <file>  # prove a copy is still good
bash tools/backup/offsite.sh --drill  <file>  # decrypt AND fully restore it
```

Output is one `.enc` file (12 KB for the current database) plus an unencrypted
`HOW-TO-DECRYPT.txt` — the command is not a secret, only the passphrase is.
Copy both anywhere: external disk, object storage, another machine.

**AES-256-CBC, PBKDF2-HMAC-SHA512, 600,000 iterations, random salt per archive.**
Plain `openssl`, deliberately: a recovery must never be blocked on installing
software, and `openssl` is already on every Mac and Linux box you might restore
from. The passphrase is fed on a file descriptor — never an argument (`ps` is
world-readable), never a temp file.

**Integrity is sealed inside the encryption.** `SHA256SUMS` is generated *before*
encrypting, so it travels within the ciphertext rather than beside it where
anyone could edit it to match altered content. Verified 2026-08-18 against all
four cases: correct passphrase passes; wrong passphrase, a **single flipped bit**,
and truncation all fail with exit 1 and a plain-language reason. The flipped-bit
case is the instructive one — CBC is malleable so the file still *decrypted*, and
the sealed checksum is what caught it. Treat the guarantee as "damage and
tampering are detected", not a formal AEAD; if an active attacker with write
access to your storage is the threat model, use `age` or `gpg` instead.

**Proven end to end, not assumed:** `--drill` decrypts an archive and runs the
full restore drill on its contents. Passed 2026-08-18 — 16/16 users, 14/14
profiles, zero orphaned foreign keys, content hashes identical to production.

### The passphrase is the whole thing — read this once, properly

It lives in your Keychain so the tooling can run unattended. **The Keychain is on
the laptop.** If the laptop is what you lost, that copy is gone with it and every
archive is unreadable permanently — there is no reset and no support line.

So create it in your password manager FIRST, save it there, and only then store
a copy for automation:

```bash
security add-generic-password -a "$USER" -s cc-backup-archive-passphrase -T /usr/bin/security -U -w
```

Nothing echoes as you paste. `offsite.sh` refuses to run until this exists, and
says exactly this if you try.

## The finding that matters most

**A `public`-only dump is NOT restorable.** Every row in `profiles` and
`push_subscriptions` has a foreign key to `auth.users`. Restoring `public` into
a fresh project fails immediately with a foreign-key violation — verified in the
drill by attempting exactly that insert:

```
REJECTED by FK — a public-only backup is NOT restorable without auth.users
```

So a backup **must** include the `auth` schema, and a restore **must** load it
first. `backup.sh` does this; a hand-rolled `pg_dump --schema=public` does not,
which is the trap this runbook exists to prevent.

## Restoring

### Case 1 — a bad migration or a bad delete, project intact

1. Stop writes: Render → the service → **Suspend** (players see the offline
   game; matches in progress are lost either way).
2. Restore in dependency order, always auth first:
   > **CORRECTED 2026-08-22 — the previous version of this step did not work.**
   > These are **data-only** dumps. Replayed over a table whose rows survive, the
   > `COPY` hits a duplicate key, **aborts, loads zero rows — and `psql` exits 0.**
   > Measured on a scratch cluster: 4 rows, 2 deleted, restore run, **still 2
   > rows, exit code 0, three commands all reporting success.** Adding
   > `ON_ERROR_STOP` alone makes the failure visible but still restores nothing.
   > **You must clear the target tables first.** Both halves are required.

   **a. Clear the target tables, children first** (the FK to `auth.users` means
   order matters, and this is the destructive step — be certain of the backup
   before running it):
   ```bash
   bash tools/backup/db-connect.sh -c "truncate table public.push_subscriptions, public.profiles"
   ```
   > `auth.users` is **not** truncated here: the `auth` schema belongs to
   > Supabase's own service, and `auth.sql` below reloads it. If you are
   > restoring into a project whose `auth.users` still holds the accounts, skip
   > `auth.sql` and reload `public.sql` only.

   **b. Reload in dependency order:**
   ```bash
   bash tools/backup/db-connect.sh -f <backup>/roles.sql
   bash tools/backup/db-connect.sh -f <backup>/auth.sql
   bash tools/backup/db-connect.sh -f <backup>/public.sql
   ```
   `db-connect.sh` is plain `psql` with the stored credential applied, so there is
   no URI to assemble while under pressure, and it now sets `ON_ERROR_STOP=1` so a
   failed load **stops and exits non-zero** instead of scrolling past. Any psql
   argument passes through.

   **c. Check the row counts came back** — see **Verify** below. Do not skip this:
   the failure mode this step was corrected for looked exactly like success.
3. Verify before resuming — see **Verify** below.
4. Resume the Render service and check `/health` reports
   `supabase=ok supabaseAdmin=ok`.

### Case 2 — the project is gone, rebuild from scratch

1. Create a new Supabase project **in ap-southeast-1** (co-located with Render;
   the original was moved out of Mumbai for exactly this reason).
2. Rebuild the schema by replaying the tracked migrations, in filename order:
   ```bash
   bash tools/backup/setup-credential.sh   # re-point it at the NEW project first
   for f in supabase/migrations/*.sql; do bash tools/backup/db-connect.sh -f "$f"; done
   ```
   The drill proved these three files reconstruct every table, index, RLS
   policy and trigger with no manual steps.
3. Load `auth.sql`, then `public.sql`, as above.
4. Re-enable **anonymous sign-ins** and **Google** (Auth → Providers), and
   **manual linking** (Auth → settings) — none of this is in a SQL dump.
5. Update the three Render env vars to the new project — `SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` — plus
   `public/config.js` (`CC_SUPABASE_URL`, `CC_SUPABASE_KEY`) and redeploy.
   **Getting one of these wrong is what caused ISSUE-035**, which silently
   broke accounts, push and deletion for nine batches. `/health` catches the
   SERVER half of it.
   > **It does not catch a mismatch between the two, and that gap is real**
   > (corrected 2026-08-21). `/health` reports on the origin *this process* holds
   > in `SUPABASE_URL`. If the env points at a working project and
   > `public/config.js` still names the old one, `/health` reports
   > `supabase:"ok"` while **every browser is refused** — the server is healthy
   > and the app is dead. The CSP now allows both origins and the server logs a
   > `[csp] WARNING` on boot when they disagree, so **read the boot log after
   > changing either**. Then confirm from a browser, not from curl: sign in and
   > watch the career numbers come back.
6. Google OAuth: add the new project's callback URL in the Google console.

## Verify — never assume a restore worked

Run this against the restored database and compare with the manifest / the
pre-restore values:

```sql
select
  (select count(*) from auth.users)                as auth_users,
  (select count(*) from public.profiles)           as profiles,
  (select count(*) from public.push_subscriptions) as push_subs,
  (select md5(coalesce(string_agg(
     p.id::text || coalesce(p.callsign,'') || p.progression::text, '|' order by p.id), ''))
   from public.profiles p)                         as profiles_fingerprint;
```

The fingerprint is the real test: equal counts can still hide corrupted
progression JSON.

**Compare against the `profiles_fingerprint` line in that backup's own
`MANIFEST.txt`** — it is computed at dump time, from the data actually in the
dump.

> **Corrected 2026-08-18.** This section used to quote a single hardcoded value,
> `66f62169a2d39b0fb7b871f77f3e2be0`, from the 2026-08-14 drill when there were
> **4** profiles. There are now 14, so that value **cannot match**, and the
> manifest it sent you to carried no fingerprint at all. A restore is done under
> pressure; meeting a mismatch you cannot explain is exactly when someone
> abandons a good backup. Run the query with `PGTZ=UTC` — `created_at` renders in
> the session timezone, and an unpinned comparison fails on formatting alone.

Then exercise the app, not just the database:

- `curl -s https://tanks.abarabrothers.com/health` → `supabase` **and**
  `supabaseAdmin` both `ok`
- sign in, confirm the career numbers came back
- enable nudges, confirm a row appears in `push_subscriptions`

## Drill schedule

Re-run a drill **whenever a migration changes the schema**, and otherwise every
few months. A restore path that has not been exercised since the last schema
change is a guess. The drill is cheap: rebuild the migrations into a throwaway
schema, reload the data, compare fingerprints, drop the schema — it touches
nothing in `public` and took about two minutes.
