# Spotlight handoff

Updated 2026-12-12. Project: `/Users/arnavverma/upes-spotlight`.

## Current status

The three UI themes and compact mobile navigation were completed and DOM-tested in the prior conversation. This continuation retained those changes, created this missing handoff, and implemented the Postgres/Storage migration. **Live deployment verification remains pending.**

The previous session's reported 36 passing tests predate this migration. Current checks: 16 unit/motion tests pass; 30 PostgreSQL/HTTP integration tests are explicitly skipped without `TEST_DATABASE_URL`. Do not describe the migration as having passed all integration tests.

## Implementation

- `server/database.mjs`: `pg` pool, verified production TLS, parameterized `$n` queries, isolated schemas, async transactions, advisory locks, and rollback cleanup hooks.
- `supabase_schema.sql`: complete tables, identity columns, constraints, indexes, RLS and private schemas. The old unresolved schema placeholder was fixed.
- `server/accounts.mjs`, `store.mjs`, `providers.mjs`, `application.mjs`: asynchronous Postgres throughout sessions/TOTP/OAuth, rate limits, payment state, board, cosmetics, campaigns and administration. Awaited API results retain existing JSON fields and media routes.
- `server/storage.mjs`: private Supabase Storage upload/download, authenticated Range reads, bucket validation, database metadata URLs, durable deletion retries and rollback compensation. No local upload files/BLOB persistence remain in the app runtime.
- `server/start.mjs` and Next adapter: async startup, `0.0.0.0`/`PORT`, health checks and graceful close. `server/http.mjs` adds explicit proxy-hop configuration; defaults ignore untrusted forwarded headers.
- `render.yaml`, `.env.example`, `package.json`: Render Free settings, complete secrets/configuration, Node >=22.16 and declared `pg` dependency.
- `server/migrate-sqlite.mjs` and `scripts/export-sqlite.py`: explicit one-time read-only legacy source import into an empty destination, media transfer, identity-counter repair and session revocation. This importer has NOT been run on the user's data or a live destination.
- Local SQLite backup/restore modules were removed. `.github/workflows/backup.yml` plus `scripts/backup-storage.py` provide an external scheduled encrypted database-and-media backup to S3. The workflow needs repository secrets and a restore drill before relying on it; it has NOT been run.
- `README.md`, `PROVIDERS.md`, and `DEPLOY_RENDER.md` contain setup, optional import, verification, recovery and a modified-file summary.

## Remaining verification

1. Install dependencies normally with registry access. `pg` and its transitive dependencies are installed locally from npm cache; Next/React/esbuild were not installed because their registry metadata was unavailable. There is no newly generated lockfile. `npm install --omit=dev` is the documented Render build command.
2. Supply a disposable `TEST_DATABASE_URL` and run `npm test`. Tests create and drop random schemas using the real schema file. Never use production. Native PostgreSQL startup was attempted in isolated temporary directories, but the sandbox rejects its shared-memory syscall; do not retry the same startup repeatedly.
3. Fix any PostgreSQL/HTTP regression failures, then verify the real Supabase private bucket, uploads, video Range behavior, Google callback, hosted admin enrollment, and a Render restart.
4. Run the optional Next build if that entry point is required; Render's standalone server does not need it.
5. Optionally run the legacy importer after selecting source/destination and backing up. Importing local demo records into the production destination makes them board entries; choose deliberately.
6. Configure and manually exercise the backup workflow, then restore into a separate project. Database-only backups do not include Storage bytes.

## Product behavior to preserve

- One calendar month in IST; cumulative XP decides rank; final top five share 90% of confirmed XP sales after refunds. Individual shares are undecided. Cosmetic revenue is separate.
- Gateway checkout stays paused. Admin records verified external INR payments; do not initiate real payments or payouts.
- INR cosmetics include nameplates, frames, banners, backgrounds, custom artwork and milestone badges.
- Video Uploads: 30 seconds/two saved slots; Plus: 60 seconds/six slots. Saved clips stay private until equipped; ownership and visibility are checked on every playback request.
- Hosted Admin requires an allowlisted Google identity, encrypted TOTP factors, replay protection, and fresh authentication for refunds/payouts. Browser writes require Origin plus `X-Spotlight-Request: 1`.
- Local practice, Google practice, hosted preview, checkout test and production remain separate schemas and Storage prefixes. For localhost practice accounts with remote storage, set `SPOTLIGHT_LOCAL_DEMO=1`; public origins reject it.

## Workspace constraints

- `.env.local` and `.data/local-practice` were not changed. Preserve both; never print secrets.
- No applicable AGENTS.md or Git repository was found. Do not spawn agents unless explicitly requested.
- Supabase plugin discovery found an available but uninstalled connector; no Supabase account was connected or modified.
- Previous source/test snapshots are in `/private/tmp/spotlight-server-before-postgres` and `/private/tmp/spotlight-test-before-postgres` (temporary, not a durable backup).
- Source conversation: `/Users/arnavverma/.codex/sessions/2026/12/11/rollout-2026-12-11T12-56-00-01a263fe-9be2-7f20-9b14-1a6357a0cd10.jsonl`.
