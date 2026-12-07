# Railway (EU region) setup

Everything runs on Railway in one EU project (tech spec 01 §1.4, decision T-02). No account or secret is configured by
this repository: create the services, point each at its config file and set the variables below.

| Service | Source | Config file | Notes |
|---|---|---|---|
| `postgres` | Railway Postgres 17 | none | Enable daily backups and PITR (7 days), see `docs/runbook.md` |
| `api` | this repo, root directory `/` | `deploy/railway/api.json` | Image `deploy/api.Dockerfile`. Runs `db:migrate` as the pre-deploy command, health check `/health` |
| `web` | this repo, root directory `/` | `deploy/railway/web.json` | Image `deploy/web.Dockerfile` (nginx, CSP and security headers, proxies `/api` to the API) |
| `redis` | Railway Redis | none | Not used yet. Rate limits are per process until the Redis adapter of `RateLimiter` lands |
| `worker` | same image as `api` | later | The statement queue and maintenance run inside the API for now (`STATEMENT_WORKER`, `MAINTENANCE`) |

Environments: `production`, `staging` and PR environments. Use separate secrets and provider keys in each. `main` deploys
to staging; production is a manual promotion (tech spec 10 §10.2). The API's pre-deploy migration runs before the new
version starts, and every migration must work with the previous release (expand, then contract).

## Variables, `api`

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | Runtime role `app_user` (no BYPASSRLS) |
| `DATABASE_SYSTEM_URL` | for jobs | Role `app_system` (BYPASSRLS), cross-firm jobs such as the audit chain check |
| `DATABASE_OWNER_URL` | yes, pre-deploy | Role `app_owner`, used only by `db:migrate` |
| `AUTH_SECRET` | yes | 32+ random characters |
| `API_BASE_URL` | yes | Public URL as the browser sees it (the web service's URL, since `/api` is proxied) |
| `WEB_ORIGINS` | yes | Comma separated allowed origins for unsafe requests (CSRF check) |
| `NODE_ENV` | yes | `production` (secure cookies, HSTS) |
| `PORT` | set by Railway | |
| `LOG_LEVEL` | no | `info` default |
| `APP_RELEASE` | no | Release id shown in logs and Sentry (for example `${{RAILWAY_GIT_COMMIT_SHA}}`) |
| `RATE_LIMIT`, `RATE_LIMIT_GENERAL_PER_MIN`, `RATE_LIMIT_AUTH_PER_MIN` | no | Default on; 600 requests and 20 sign-ins per IP per minute |
| `CAPTCHA_DRIVER`, `TURNSTILE_SECRET_KEY`, `CAPTCHA_AFTER_FAILURES` | no | `off` by default. Set `turnstile` and the secret to demand a captcha after 3 failed sign-ins |
| `SENTRY_DSN` | no | Without it errors are only logged |
| `RESEND_API_KEY`, `EMAIL_FROM` | for real mail | Without a key mail is logged |
| `STORAGE_DRIVER`, `STORAGE_DIR` | no | `local` writes under `STORAGE_DIR`; mount a Railway volume there until the R2 adapter exists |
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

| Variable | Default | Meaning |
|---|---|---|
| `API_UPSTREAM` | `http://api.railway.internal:3000` | Private URL of the API service (`http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}`) |
| `PORT` | set by Railway | |

The Turnstile site key is a public value the SPA reads from its config object (tech spec 01 §1.5); it is not needed until
the sign-in screen renders the widget.

## Checks after a deploy

```bash
curl -fsS https://<web-host>/api/openapi.json | head -c 200   # API reachable through the proxy
curl -fsS https://<api-private-or-public-host>/ready           # database reachable, 503 otherwise
curl -sI https://<web-host>/ | grep -i -E 'content-security-policy|strict-transport'
```

Local image builds: `docker build -f deploy/api.Dockerfile -t sp-api .` and `docker build -f deploy/web.Dockerfile -t sp-web .`.
