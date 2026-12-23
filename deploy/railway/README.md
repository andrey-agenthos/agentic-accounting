# Railway (EU region) setup

Everything runs on Railway in one EU project (tech spec 01 §1.4, decision T-02). No account or secret is configured by
this repository: create the services, point each at its config file and set the variables below.

| Service    | Source                        | Config file                  | Notes                                                                                                                                                                                                                      |
| ---------- | ----------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres` | Railway Postgres 17           | none                         | Enable daily backups and PITR (7 days), see `docs/runbook.md`                                                                                                                                                              |
| `api`      | this repo, root directory `/` | `deploy/railway/api.json`    | Image `deploy/api.Dockerfile`. Runs `db:release` (`db:bootstrap`, then `db:migrate`) as the pre-deploy command, health check `/health`                                                                                     |
| `web`      | this repo, root directory `/` | `deploy/railway/web.json`    | Image `deploy/web.Dockerfile` (nginx, CSP and security headers, proxies `/api` to the API)                                                                                                                                 |
| `redis`    | Railway Redis                 | none                         | BullMQ queues, SSE pub/sub, shared rate limits. Set `maxmemory-policy noeviction` (BullMQ requirement) and keep persistence on                                                                                             |
| `worker`   | same image as `api`           | `deploy/railway/worker.json` | Runs `node --import tsx src/worker.ts` from `apps/api` (Node itself, so SIGTERM on a deploy ends in a clean exit and Railway does not report the replaced container as crashed; the same holds for `api`, whose start command must be empty or `node --import tsx src/main.ts`): queue consumers, repeatable jobs and the timers (statements, documents, digests, maintenance). No port, no health check. Run **one replica** until the statement tick is lock-guarded |
| `site`     | `deploy/site` uploaded with `railway up` (not from git) | `deploy/site/Dockerfile` | Public website tabula.ba (Caddy, static). Rebuild the page with `python3 deploy/site/build.py`, then from `deploy/site`: `railway up --service site`. Health check `/`. Domains `www.tabula.ba` (canonical) and `tabula.ba` (redirects to www; the registrar's DNS cannot point the apex at Railway, so it forwards instead) |

Environments: today only `production`. **A push to `main` deploys `api`, then `web`, to production from GitHub Actions**
(job `deploy` in `.github/workflows/ci.yml`), and only after the `check`, `security` and `images` jobs pass. It runs
`railway up --ci` on the tested checkout, so production runs exactly that commit. It needs the repository secret
`RAILWAY_TOKEN`: a Railway **project token** (project Tabula → Settings → Tokens, environment `production`). Railway's own
GitHub trigger is not used (the Railway GitHub app is not installed on the repo owner); do not install it, or every push
would deploy twice and before CI. The repository variable `CI_TESTS=off` (GitHub → Settings → Secrets and variables →
Actions → Variables, or `gh variable set CI_TESTS --body off`) skips typecheck, tests and build in `check`, so a push
deploys after the secret scan, the image builds and the migration check alone; `[tests]` in a commit message runs them
for that push. It is for the phase without customers: set it back to `on` before the first one. A `staging` environment and PR environments (tech spec 10 §10.2) are not set up yet;
once they are, `main` should deploy to staging and production should become a manual promotion. `site` is still
uploaded by hand. The API's pre-deploy migration runs before the new
version starts, and every migration must work with the previous release (expand, then contract).

## Variables, `api`

| Variable                                                                 | Required                 | Meaning                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                           | yes                      | Runtime role `app_user` (no BYPASSRLS)                                                                                                                                                                                                                                                            |
| `DATABASE_SYSTEM_URL`                                                    | for jobs                 | Role `app_system` (BYPASSRLS), cross-firm jobs such as the audit chain check                                                                                                                                                                                                                      |
| `DATABASE_OWNER_URL`                                                     | yes, pre-deploy          | Role `app_owner`, used only by `db:migrate`                                                                                                                                                                                                                                                       |
| `DATABASE_BOOTSTRAP_URL`                                                 | yes, pre-deploy          | Superuser URL (`${{Postgres.DATABASE_URL}}`), used only by `db:bootstrap`: creates the three roles and extensions and sets each role's password from its URL above. Idempotent                                                                                                                    |
| `AUTH_SECRET`                                                            | yes                      | 32+ random characters                                                                                                                                                                                                                                                                             |
| `API_BASE_URL`                                                           | yes                      | Public URL as the browser sees it (the web service's URL, since `/api` is proxied)                                                                                                                                                                                                                |
| `WEB_ORIGINS`                                                            | yes                      | Comma separated allowed origins for unsafe requests (CSRF check)                                                                                                                                                                                                                                  |
| `NODE_ENV`                                                               | yes                      | `production` (secure cookies, HSTS)                                                                                                                                                                                                                                                               |
| `PORT`                                                                   | set by Railway           |                                                                                                                                                                                                                                                                                                   |
| `LOG_LEVEL`                                                              | no                       | `info` default                                                                                                                                                                                                                                                                                    |
| `APP_RELEASE`                                                            | no                       | Release id shown in logs and Sentry (for example `${{RAILWAY_GIT_COMMIT_SHA}}`)                                                                                                                                                                                                                   |
| `REDIS_URL`                                                              | for production           | `${{redis.REDIS_URL}}`, on `api` and `worker`. Unset: jobs, SSE and rate limits stay in-process (development)                                                                                                                                                                                     |
| `PROCESS_ROLE`                                                           | yes with Redis           | `api` on the api service, `worker` on the worker service (`all` runs both in one process, for local use)                                                                                                                                                                                          |
| `QUEUE_PREFIX`                                                           | no                       | Redis key prefix, default `sp`. Use one per environment if staging and production share a Redis                                                                                                                                                                                                   |
| `RATE_LIMIT`, `RATE_LIMIT_GENERAL_PER_MIN`, `RATE_LIMIT_AUTH_PER_MIN`    | no                       | Default on; 600 requests and 20 sign-ins per IP per minute                                                                                                                                                                                                                                        |
| `CAPTCHA_DRIVER`, `TURNSTILE_SECRET_KEY`, `CAPTCHA_AFTER_FAILURES`       | no                       | `off` by default. Set `turnstile` and the secret to demand a captcha after 3 failed sign-ins                                                                                                                                                                                                      |
| `SENTRY_DSN`                                                             | no                       | Without it errors are only logged                                                                                                                                                                                                                                                                 |
| `RESEND_API_KEY`, `EMAIL_FROM`                                           | for real mail            | Without a key mail is logged                                                                                                                                                                                                                                                                      |
| `STORAGE_DRIVER`, `STORAGE_DIR`                                          | no                       | `local` (default) writes under `STORAGE_DIR` (needs a Railway volume); `r2` uses Cloudflare R2; `memory` is for tests                                                                                                                                                                             |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | when `STORAGE_DRIVER=r2` | The API refuses to start with `r2` and any of these missing. Create the bucket with the **EU jurisdiction** and an API token scoped to that bucket (Object Read & Write)                                                                                                                          |
| `R2_ENDPOINT`                                                            | no                       | Overrides `https://<account>.eu.r2.cloudflarestorage.com`                                                                                                                                                                                                                                         |
| `EMAIL_DRIVER`                                                           | for real mail            | `log` (default: mail goes to the log) or `resend`                                                                                                                                                                                                                                                 |
| `RESEND_API_KEY`                                                         | with `resend`            | Resend API key with sending access; the process refuses to start without it                                                                                                                                                                                                                       |
| `EMAIL_FROM`                                                             | with `resend`            | `Name <address>` on a domain verified in Resend (SPF, DKIM, DMARC records)                                                                                                                                                                                                                        |
| `RESEND_WEBHOOK_SECRET`                                                  | with `resend`            | Signing secret (`whsec_…`) of the Resend webhook pointed at `https://<api>/api/webhooks/resend`, events `email.bounced`, `email.complained`, `email.failed`, `email.delivered`, `email.opened`. Needs `DATABASE_SYSTEM_URL` (the handler and the send-time suppression check use the system role) |
| `RESEND_API_URL`                                                         | no                       | Only to aim at a local fake of the Resend API                                                                                                                                                                                                                                                     |
| `STORAGE_DRIVER`, `STORAGE_DIR`                                          | no                       | `local` writes under `STORAGE_DIR`; mount a Railway volume there until the R2 adapter exists                                                                                                                                                                                                      |
| `PARSER_DRIVER`                                                          | no                       | `fake` (default, no network) or `vorxos` for real statement parsing and OCR                                                                                                                                                                                                                       |
| `VORXOS_BASE_URL`, `VORXOS_API_KEY`, `VORXOS_WEBHOOK_SECRET`             | with `vorxos`            | Platform VorxOS account. Register `https://<web domain>/api/webhooks/vorxos` as the webhook URL (signature `X-Vorxos-Signature`, HMAC-SHA256 with the secret). Without the webhook, polling still works                                                                                           |
| `BILLING_WEBHOOK_SECRET`                                                 | for billing              |                                                                                                                                                                                                                                                                                                   |
| `AI_DRIVER`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`                      | for matching AI          | `AI_DRIVER=anthropic` needs the key; `off` (default) leaves matching deterministic. Model defaults to `claude-haiku-5-5`                                                                                                                                                                          |
| `AI_MAX_CALLS_PER_FIRM_DAY`, `AI_MAX_COST_USD_PER_FIRM_DAY`              | no                       | Rolling 24 h caps per firm (defaults 200 calls, 2 USD); over the cap lines are treated as AI unavailable                                                                                                                                                                                          |
| `REGISTRATION_MODE`                                                      | no                       | `request` (default): new firms sign up only with a link from an approved access request (`/request-access`, review link to the operator); `open`: anyone can sign up                                                                                                                              |
| `OPERATOR_EMAILS`                                                        | for access requests      | Comma separated addresses that get the access-request alert with the review link and the "registered" note. Empty: the API logs a warning at boot and the links are only in the log (`access.requested`) and in `pnpm --filter @sp/api access:list`                                               |
| `ACCESS_REVIEW_LINK_DAYS`                                                | no                       | Days a review link stays valid, default 90                                                                                                                                                                                                                                                        |
| `ACCESS_RETENTION_MONTHS`                                                | no                       | Declined and registered requests are deleted after this many months (daily job `access.purge_old`), default 12                                                                                                                                                                                    |

### R2 bucket CORS

Browsers PUT uploads straight to a presigned URL and show PDFs from presigned GET URLs, so the bucket needs CORS (R2 dashboard, bucket Settings, CORS policy). Keep the bucket private; never enable the public `r2.dev` URL.

```json
[
  {
    "AllowedOrigins": ["https://<web-origin>"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type", "content-length"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Use the same origins as `WEB_ORIGINS` (add the local Vite origin only for a development bucket). Upload URLs are valid for at most 15 minutes and read URLs for 1 hour. The signed `Content-Type` (and `Content-Length`, when known) must be sent exactly as signed or R2 answers 403.

## Variables, `worker`

Same variables as `api` (it is the same image and config): `DATABASE_URL`, `DATABASE_SYSTEM_URL`, `AUTH_SECRET`, `API_BASE_URL`,
`WEB_ORIGINS`, `REDIS_URL`, provider keys. `PROCESS_ROLE=worker` is forced by the entrypoint and requires `REDIS_URL`.
Repeatable jobs (`obligations.*`, `obligation-email.sweep`, `statements.tick`) are registered at worker boot with
`tz: Europe/Sarajevo` and are safe to register again on every deploy (BullMQ job schedulers are upserted by id).
Failed jobs are retried five times with exponential backoff (5 s, 10 s, ...), then kept 14 days as failed jobs and reported to Sentry.
| `BILLING_WEBHOOK_SECRET` | stub driver | Shared secret of the stub provider's `/api/webhooks/billing` (development only) |
| `BILLING_DRIVER` | no | `stub` (default, no money moves) or `stripe` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` | with `BILLING_DRIVER=stripe` | Secret API key, signing secret (`whsec_...`) of the webhook endpoint, and the monthly price id. The API refuses to start without them |
| `STRIPE_PRICE_ID_YEARLY` | no | Yearly prepay price; without it the yearly interval is refused for cards |

### Stripe setup

1. Product "Per active SP per month" with a **recurring, licensed, per-unit** monthly price in BAM (15.00); optionally a yearly price. The API sets the quantity from the number of active SPs (checkout, then daily).
2. Webhook endpoint `https://<web domain>/api/webhooks/stripe` (the web service proxies `/api`) with events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.finalized`, `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`. Copy its signing secret to `STRIPE_WEBHOOK_SECRET`.
3. Customer Portal enabled in the Stripe dashboard (payment methods, invoices, cancellation).
4. Card data never reaches this system: Checkout and the Portal are hosted by Stripe.

## Variables, `web`

| Variable       | Default                            | Meaning                                                                                 |
| -------------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| `API_UPSTREAM` | `http://api.railway.internal:3000` | Private URL of the API service (`http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}`) |
| `PORT`         | set by Railway                     |                                                                                         |

The Turnstile site key is a public value the SPA reads from its config object (tech spec 01 §1.5); it is not needed until
the sign-in screen renders the widget.

## Checks after a deploy

```bash
curl -fsS https://<web-host>/api/openapi.json | head -c 200   # API reachable through the proxy
curl -fsS https://<api-private-or-public-host>/ready           # database reachable, 503 otherwise
curl -sI https://<web-host>/ | grep -i -E 'content-security-policy|strict-transport'
```

Local image builds: `docker build -f deploy/api.Dockerfile -t sp-api .` and `docker build -f deploy/web.Dockerfile -t sp-web .`.
