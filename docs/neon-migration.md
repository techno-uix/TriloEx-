# Neon database cutover

Application data is stored in Neon in the `app_documents` table. The table
preserves the Firestore collection/document shape as JSONB so existing app
behavior and imported document IDs remain intact. Firebase Authentication
continues to provide sign-in and account administration; Firebase Storage is
still used for existing receipt cleanup.

## Configure a local Neon connection

Create a pooled connection string for the Neon project and set it as
`NEON_DATABASE_URL` in a local environment file or your shell. Keep it
server-only; never use a `NEXT_PUBLIC_` prefix or commit the value. Choose a
Neon region close to the Vercel deployment and monitor the project's storage
and compute limits.

Apply the Neon schema. Migration `0002_app_documents.sql` copies the imported
Firestore documents into the active application table without overwriting
documents already written there:

```powershell
npm run db:neon:migrate
```

If local DNS prevents the Node.js connection, run the SQL in
[`0001_firestore_import_stage.sql`](../db/migrations/0001_firestore_import_stage.sql)
and then [`0002_app_documents.sql`](../db/migrations/0002_app_documents.sql)
in the Neon Console SQL Editor. The statements are idempotent; once local
connectivity works, run the migration command to record their checksums.

## Import or refresh data

The import reads Firestore and therefore consumes Firestore reads. A dry run
must be bounded:

```powershell
npm run db:neon:backfill -- --collection expenses --dry-run --limit 25
```

To write a bounded sample to Neon, explicitly pass `--write`:

```powershell
npm run db:neon:backfill -- --collection expenses --write --limit 25
```

An unbounded collection import requires the additional `--confirm-full` flag.
The importer writes each document to both the import history table and
`app_documents`; re-running it refreshes documents that still exist. It does
not delete records removed from Firestore, so deletions require a separately
planned reconciliation. Run a dry run and review the Neon data before enabling
the application against the database.

To copy only missing documents without overwriting existing Neon data, add
`--preserve-existing` to a write command:

```powershell
npm run db:neon:backfill -- --collection expenses --write --confirm-full --preserve-existing
```

## Nightly transaction sync

Vercel runs `/api/cron/firestore-to-neon` daily at 2:00 AM India Standard Time
(20:30 UTC). Add a strong `CRON_SECRET` to the Vercel project environment;
Vercel sends it as a bearer token when invoking the cron route. The route also
requires the Firebase Admin and Neon environment variables above, and the Neon
migrations must already be applied.

The job reads the full Firestore `expenses` collection each run and records the
outcome in `firestore_import_runs`. It adds documents missing from
`app_documents` but preserves matching Neon documents. The full collection scan
keeps it from missing backdated transactions, at the cost of Firestore reads
each night. This cron takes effect only after deploying this workspace to
Vercel; it does not change a separate existing deployment.

To run it immediately after deployment, set `CRON_SECRET` in the PowerShell
environment and call the endpoint:

```powershell
Invoke-RestMethod `
  -Uri "https://<your-deployment-domain>/api/cron/firestore-to-neon" `
  -Headers @{ Authorization = "Bearer $env:CRON_SECRET" }
```
