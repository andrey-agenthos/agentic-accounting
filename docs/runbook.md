# Runbook

Short operating notes for the Railway deployment (`deploy/railway/README.md`). Targets from business 23.5: daily
backups, point-in-time recovery (PITR) for 7 days.

## Where to look first

| Symptom | Check |
|---|---|
| Site down | Railway service status; `GET /health` on the API (process alive) and `GET /ready` (database reachable; 503 when not) |
| One user's error | Ask for the request id (shown in the error envelope and in the `x-request-id` response header), search the API logs for `request_id` |
| Errors in general | Sentry (when `SENTRY_DSN` is set); otherwise filter the logs for `"level":50` |
| Slow requests | Logs show `responseTime` on each `request completed` line; filter by `operation` |
| Sign-in trouble | 429 `RATE_LIMITED`: per-IP 20 per minute, per account 10 per 15 minutes (in-process windows; a restart clears them). 422 `CAPTCHA_REQUIRED`: three failures for that account or IP in 15 minutes |

Logs are pino JSON. Every request line carries `request_id`; handled operations also carry `firm_id`, `sp_id`, `actor`
and `operation`. JMBG, account numbers, e-mail addresses, names, passwords and tokens are redacted by the serializer
(`apps/api/src/security/logger.ts`); do not log request bodies.

## Backups and PITR

1. Railway Postgres service, **Backups**: enable the daily schedule and PITR with 7 days retention. Do this when the
   production database is created and confirm it again after any plan change.
2. Backups live in the same Railway project and region. For a copy outside Railway, run a weekly
   `pg_dump --format=custom "$DATABASE_OWNER_URL" > sp-$(date +%F).dump` from a trusted machine and store it encrypted.
3. Document files are in storage (`STORAGE_DIR` volume now, R2 later). They are not part of the database backup; back
   the volume up (or rely on R2 object versioning) separately.

## Restore drill

Run before go-live, then every quarter and after changing the database plan. Never restore over production first.

1. Pick a restore point (for example "30 minutes ago"). Note the time and the newest audit event you expect to see.
2. In Railway, restore the Postgres service **to a new service** at that point in time (or restore a daily backup to a new
   service). Wait until it reports ready.
3. Point a throwaway `api` instance (staging environment) at the restored database:
   `DATABASE_URL`, `DATABASE_SYSTEM_URL`, `DATABASE_OWNER_URL` of the restored service, `MAINTENANCE=off`,
   `STATEMENT_WORKER=off`. Open `GET /ready`.
4. Verify:
   - `SELECT max(at) FROM audit_event;` is at or just before the restore point.
   - Row counts of `firm`, `sp`, `invoice`, `statement_line`, `income_entry` match production within the expected delta.
   - The audit chain is intact: call `AuditChainVerifier.verifyAll()` (it also runs every 6 hours) or watch the API log
     for `audit chain broken`. Any such line after a restore means rows were lost mid-chain.
   - Sign in as a test accountant and open one SP's monthly overview and one invoice PDF.
5. Record in the drill log below: date, restore point, time to usable database, problems found. Target: a usable
   database in under 60 minutes.
6. Delete the restored service and the throwaway API instance.

### Real restore (data loss or corruption)

1. Put the API in maintenance: scale the `api` service to zero (or deploy with `MAINTENANCE=off` and block traffic at the web service).
2. Restore to a **new** Postgres service at the last good point, check as in the drill, then switch `DATABASE_*` of the
   `api` service to it and redeploy. Keep the damaged database until the incident is closed.
3. Changes after the restore point are lost; list the affected firms from logs and tell them which period to re-enter.

### Drill log

| Date | Restore point | Time to usable | Result / follow-ups |
|---|---|---|---|
| _not run yet_ | | | Required before go-live (tech spec 90.5, risk 5) |

## Audit log integrity

`audit_event` is append only for the application roles and every row joins a per-firm SHA-256 hash chain
(`seq`, `prev_hash`, `hash`; `apps/api/src/platform/audit.ts`). The verifier detects an edited row, a removed row inside
the chain, a rewritten link, and rows removed from the tail (the last row must match `audit_chain_head`). Someone with
owner-level database access could rewrite the head too, so keep the log line `firm <id>: N events, head <seq>` in the log
drain: the head `seq` must never decrease between runs.

If a chain is reported broken: do not delete anything, restore a copy at an earlier point (drill steps 2 to 3) and compare
the rows around the reported `seq` to find what changed; escalate as a security incident.

## Secrets

Rotate `AUTH_SECRET` (signs sessions: everyone signs in again), database passwords, `RESEND_API_KEY`,
`TURNSTILE_SECRET_KEY` and `BILLING_WEBHOOK_SECRET` in Railway variables, per environment, then redeploy. Secrets never
go into the repository or the web build; the SPA only receives public values.

## Migrations

Run as the `api` pre-deploy command (`pnpm --filter @sp/db db:migrate`, role `app_owner`). A failed migration fails the
deploy and the previous version keeps serving. Migrations must be backward compatible with the previous release
(add first, remove in a later release). To roll back a release, redeploy the previous image; never edit an applied migration.
