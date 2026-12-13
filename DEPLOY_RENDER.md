# Supabase and Render Free setup

The app stores profiles, XP, cosmetics, receipts, sessions, OAuth flows, rate limits, TOTP factors and activity in Supabase Postgres. Media lives in a private Supabase Storage bucket. Render needs no persistent disk. The prebuilt HTML/CSS/JavaScript and Three.js bundle are served by the Node HTTP server.

## 1. Prepare Supabase

1. Create a Supabase project and retain its database password.
2. Open **SQL Editor**, paste the complete `supabase_schema.sql` file, and run it once. It is repeatable. It creates `spotlight`, `spotlight_google_practice`, `spotlight_practice`, `spotlight_checkout_test`, and `spotlight_preview` with tables, constraints, identities and indexes. It enables RLS with no browser policies and revokes public schema access. Keep these schemas out of the public Data API's exposed schemas. The server uses a database owner connection; it does not use the browser Data API for SQL.
3. Open **Connect → Session pooler**, select the IPv4-compatible PostgreSQL connection string (normally port 5432), insert your password, and save it as `DATABASE_URL`. URL-encode special characters in the password. Use the session pooler for this `pg` backend. Production always enables TLS with certificate verification. If certificate validation needs your project's root CA, download it from Supabase and set `DATABASE_CA_CERT` to its PEM text, using literal `\n` between lines.
4. Under **Storage**, create a **private** bucket named `spotlight-media`. Set its size limit to at least **24 MiB** (25,165,824 bytes), and allow `video/mp4`, `image/jpeg`, `image/png`, `image/webp`, and `image/gif`. Do not add public read policies. The app rejects a public bucket during startup.
5. From the project's API settings, copy the project URL, anon/publishable key, and server service-role key into `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Set `SUPABASE_STORAGE_BUCKET=spotlight-media`. The service-role key must remain server-only.
6. Enable **Google** under **Authentication → Providers**. Create/configure the Google OAuth client with Supabase's callback URL, usually `https://PROJECT.supabase.co/auth/v1/callback`. Set Supabase's Site URL to your Render HTTPS origin and add `https://YOUR-SERVICE.onrender.com/auth/callback?flow=*` to allowed redirects. Add the localhost equivalent only for local provider testing. See `PROVIDERS.md` for details.

The stored media URLs identify objects inside the private bucket. They are not exposed as direct playback URLs. Existing `/avatars/:id`, `/media/artwork/:id`, and `/media/videos/:id.mp4` routes retrieve objects using server credentials, retain ownership/public-equipment checks, and preserve video Range responses. This allows existing profile data, CSP and frontend behavior to keep using the same URLs.

## 2. Optional: transfer the existing local data

Do this from your Mac before opening the hosted site. Python 3 is needed only for reading the old SQLite files during this one-time import.

1. Stop the old Spotlight server. Keep a backup copy of its mode directory, including SQLite WAL files if present. Do not delete `.data`.
2. Configure `.env.local` with the **destination** Supabase credentials, the destination HTTPS `APP_ORIGIN`, and the **original** `SPOTLIGHT_MFA_KEY` if enrolled authenticators should carry forward. Keep this file private. The full `.env.example` lists settings.
3. Run `npm install` and `npm run db:check` after installing the schema in Supabase.
4. Import the appropriate source directory into an empty destination. For the local demo directory:

   ```sh
   npm run db:import-sqlite -- .data/local-practice
   ```

   For an existing hosted board, use its `google-production` directory instead. This explicit command copies that source into the mode selected by the destination environment. Importing demo records into production will make them real board entries; choose your source deliberately.
5. The importer copies profiles, awards, receipts, cosmetic ownership, campaigns, factors and media, preserves identity ordering, and restores Postgres identity counters. It reads source files in read-only mode. The destination must be empty; database changes roll back on failure and uploaded objects are queued for removal. Sessions and pending OAuth flows are revoked; sign in again afterward. Keep the original SQLite directory until you verify the imported totals and media.

No import is performed automatically at startup. A new deployment without this step starts with an empty production board.

## 3. Deploy Render

1. Put the project in your Git repository, excluding `.env.local`, `.data`, and `node_modules`. Commit `package.json`, `supabase_schema.sql`, `render.yaml`, server sources, frontend assets, tests and docs. Do not commit keys.
2. Create a **Free Web Service** from that repository, or use `render.yaml` as a Blueprint. Choose the project folder as the root if it sits inside a larger repository.
3. Set **Build Command** to `npm install --omit=dev`, **Start Command** to `npm start`, and **Health Check Path** to `/health`. Use Node **22.16+**. The standalone server requires no Next.js build.
4. Set these environment values in Render:

   | Variable | Value |
   |---|---|
   | `NODE_VERSION` | `22.16.0` or a newer supported Node release |
   | `NODE_ENV` | `production` |
   | `APP_ORIGIN` | Your exact public HTTPS origin, without a trailing slash |
   | `DATABASE_URL` | Supabase session-pooler connection string |
   | `DATABASE_CA_CERT` | Project CA PEM, if required for verified TLS |
   | `SUPABASE_URL` | Supabase project HTTPS origin |
   | `SUPABASE_ANON_KEY` | Project anon/publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Server service-role secret |
   | `SUPABASE_STORAGE_BUCKET` | `spotlight-media` |
   | `SPOTLIGHT_MFA_KEY` | Stable output from `openssl rand -hex 32` |
   | `ADMIN_USER_IDS` | Full `google:UUID` IDs, comma-separated; initially empty |
   | `SPOTLIGHT_SEED_DEMO` | `0` |
   | `SPOTLIGHT_TRUSTED_PROXY_HOPS` | `1` on Render Web Services; `0` for direct/local Node access |
   | `ENABLE_DEMO_ADMIN` | `0` |

   Render supplies `PORT`; the server binds to `0.0.0.0`. Keep one instance for the initial launch. No `SPOTLIGHT_DATA_DIR` or local backup directory is needed.
5. Deploy and check `https://YOUR-SERVICE.onrender.com/health` for `200` and `{"ok":true}`. Sign in with Google, read your own `user.id` at `/api/session`, add the full value to `ADMIN_USER_IDS`, and redeploy. Sign in again and enroll an authenticator at `/admin`.
6. Verify a student profile, free XP task, INR cosmetic order, admin confirmation, avatar/artwork upload, private video, equipped video, and video seeking. Confirm they survive a Render restart. Gateway checkout stays paused; no real payment is initiated by this setup.

Render Free can sleep while idle. Sessions, pending orders and media survive because they are remote. Reconciliation and media cleanup resume on the next start; they do not run while the web service sleeps. The blueprint sets `SPOTLIGHT_TRUSTED_PROXY_HOPS=1` for Render ingress; add the same variable when configuring a Web Service manually. Direct/local Node access keeps the default of 0. Verify distinct-network rate limits and the appended-header chain after deployment; `PROVIDERS.md` covers the trust boundary and extra proxies.

## 4. Verify the migration

```sh
npm test
# Use a separate, disposable PostgreSQL database for the full regression suite:
TEST_DATABASE_URL='postgresql://USER:PASSWORD@TEST_HOST:5432/TEST_DB' npm test
```

The full suite installs the real schema in random test schemas, uses separate connection pools for concurrency checks, and cleans up its schemas. It uses storage and auth/payment fixtures, so it never creates real purchases. Do not use a production URL. For localhost practice with remote storage, use `APP_ORIGIN=http://localhost:3000`, `NODE_ENV=development`, and `SPOTLIGHT_LOCAL_DEMO=1`; enable `ENABLE_DEMO_ADMIN=1` if needed. This mode is rejected for public origins.

Without `TEST_DATABASE_URL`, database-dependent tests are explicitly skipped. Unit checks cover transaction connection scoping, rollback cleanup, Storage permissions/ranges, private bucket enforcement, mode isolation, proxy trust and provider configuration.

This workspace could not start native PostgreSQL because the sandbox denies shared memory, and no test database credentials were supplied. Full PostgreSQL/HTTP regressions and a live Supabase upload/OAuth check therefore remain required before launch. The optional Next.js build also needs an ordinary dependency install with registry access.

## 5. Daily off-host backups and recovery

Configure `.github/workflows/backup.yml` after pushing the repository. It runs daily on GitHub's runner, independently of Render sleep. It exports all Spotlight schemas, downloads the private bucket, encrypts the combined archive using an age public key, and writes it to your separate S3 backup bucket. It does not write backup files on the Render service.

Add repository secrets: `BACKUP_DATABASE_URL` (direct/session connection with backup access), `BACKUP_DATABASE_CA_CERT` if needed, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `BACKUP_AGE_RECIPIENT`, `BACKUP_S3_URI` (for example `s3://YOUR-BACKUPS/spotlight`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`. Generate an age key pair and keep the private identity outside GitHub; use its public recipient for `BACKUP_AGE_RECIPIENT`. Grant the backup writer only the required bucket-prefix permissions. Run the workflow manually once and restore into a separate project before relying on the schedule. Repository scheduled workflows must remain enabled.

For recovery, stop the service, decrypt the archive with your age identity, and restore `database.dump` with a compatible `pg_restore` into a fresh destination. Restore `media/` objects into the private bucket with their original keys. If the project URL or bucket changes, update `storage_url` values in `avatars`, `artwork_assets`, and `profile_videos` to the new prefix. Clear `sessions`, `spotlight_oauth`, and `mfa_enrollments` in every restored schema, then restart with the original MFA encryption key. Verify XP, receipts and representative media before switching traffic. Supabase-managed database backups are an alternative if your plan provides them, but database backups alone do not restore Storage file contents.

## Files changed in this migration

- `server/database.mjs`, `supabase_schema.sql`: PostgreSQL pool/TLS, schema isolation, transactions, parameterized queries, tables and indexes.
- `server/store.mjs`, `server/accounts.mjs`, `server/providers.mjs`: async Postgres persistence, identity ordering, sessions/TOTP/OAuth/payment state, remote media metadata.
- `server/storage.mjs`, `server/application.mjs`: private bucket validation, remote upload/download/deletion, permission and Range handling, awaited API results.
- `server/start.mjs`, `server/http.mjs`, `server/maintenance.mjs`, `app/[[...path]]/route.js`: Render binding, graceful shutdown, proxy trust, async entry points and remote maintenance. Existing `/health` now checks Postgres.
- `server/admin-recovery.mjs`, `server/check-database.mjs`, `server/migrate-sqlite.mjs`, `scripts/export-sqlite.py`: recovery, connection check and optional legacy import. Local SQLite backup/restore modules were removed.
- `package.json`, `.env.example`, `render.yaml`: `pg`, runtime/scripts, server secrets and Free deployment configuration.
- `test/*`, deployment/provider/README docs, `handoff.md`, and the external backup workflow/scripts: regression fixtures, verification limits and operating instructions.

The previous theme/mobile changes in `public/` are retained. Their implementation predates this migration.
