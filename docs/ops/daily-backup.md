# Daily backup (in the app) and restoring one

Since 2026-12-05 the API backs itself up once a day, so sellers' listings, photos and accounts survive a bad change
even on Neon's Free plan (whose history window is short). This sits beside Neon's point-in-time restore
([database-restore.md](database-restore.md)) and the off-site Blob copy ([blob-backup.md](blob-backup.md)); it does
not replace them.

## What it does

- **When:** every worker cycle (the daily cron at 05:00 UTC, and the background catch-up after requests) runs `runBackup` (`apps/api/src/modules/backups.ts`). It copies new listing photos every run and writes one database copy at most every 20 hours.
- **Database:** every table except short-lived ones (one-time codes, rate-limit windows, idempotency keys) as JSON, gzipped and encrypted (AES-256-GCM, key from `BACKUP_KEY`, or from `AUTH_SECRET` when that is not set), at `backups/db/<date>-<id>.knbk` in the private Blob store. Table `backups` lists each copy.
- **Photos:** each listing photo (all three sizes) is copied once to `backups/files/photos/…`; table `backup_files` tracks them.
- **Keeping:** copies older than `BACKUP_KEEP_DAYS` (14) are removed, but the newest three good copies always stay. A photo copy goes 14 days after its photo was removed, so deleted accounts' photos do not live on in backups.
- **Alerts** in `/health/details`: `backups have no key: set BACKUP_KEY`, `no backup made yet`, `last backup N h ago` (over `BACKUP_ALERT_HOURS`, 26) and `last backup failed`.

## Setup: none needed

It runs by itself once deployed: Vercel's daily cron (`apps/api/vercel.json`, 05:00 UTC) starts the worker cycle,
which backs up. The encryption key is derived from `AUTH_SECRET` (for backups only), which is already set, so a
deploy is all it takes. `/health/details` → `backup` shows the last copy and `keySource`.

Optional:

- Set a separate `BACKUP_KEY` (a long random secret, for example `openssl rand -base64 48`) if you may ever rotate `AUTH_SECRET`. **Whichever secret encrypts a backup is needed to open it**: keep a copy in your password manager. Changing it makes older copies unreadable (they are only kept 14 days anyway).
- `BACKUPS=off` turns backups off (they are off by default in development and tests).

The copies live in the **same** Blob store as the photos: they cover a bug, a bad migration or a mistaken delete,
not the loss of the store or the Vercel account. For that, keep running the weekly off-site copy in
[blob-backup.md](blob-backup.md), which picks up `backups/` too.

## Restore

The restore loads a copy into a database **with no accounts** (it refuses otherwise), so nothing live is overwritten.

1. Turn on `MAINTENANCE_MODE` ([database-restore.md](database-restore.md) step 1).
2. Create an empty Neon branch or database and get its connection string.
3. On a trusted machine, with the API project's `BACKUP_KEY` (or, if none is set, its `AUTH_SECRET` as `BACKUP_KEY`) and Blob token in the environment (not in shell history):

   ```bash
   cd apps/api
   DATABASE_URL="<empty database>" pnpm backup:restore --key backups/db/<date>-<id>.knbk          # opens it, shows counts
   DATABASE_URL="<empty database>" pnpm backup:restore --key backups/db/<date>-<id>.knbk --yes    # migrates, loads, puts photos back
   ```

   List the copies with `select started_at, storage_key, row_count from backups where ok and removed_at is null order by started_at desc`.
4. Check it (sign in, open a listing and a project), then point the API's `DATABASE_URL` at it and redeploy. Changes after the copy was made are gone: tell the people affected.

`pnpm --filter @bw/api backup:run` makes a copy by hand (for example before a risky change).

**Tested:** `apps/api/test/backups.test.ts` backs up a seller's account, listing, photo and a buyer's favourite,
restores them into a fresh instance, and checks the listing page, the photo and the seller's session work there. A
full demo database (every table the seed fills) was backed up and restored the same way on 2026-12-05.
