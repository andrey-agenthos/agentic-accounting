# Tabula

Bookkeeping built around the accountant, for sole proprietors (samostalni preduzetnici, SP) in the Republic of Srpska. An accounting firm
keeps the books of many SPs in one place: invoices, bank statements, the income book, expenses, taxes and contributions,
official forms (1002, 1007) and payment slips. Each SP can sign in to see and add their own data.

- Business spec: [`spec/business-spec`](spec/business-spec)
- Tech spec: [`spec/tech-spec`](spec/tech-spec) (start at [`00-index.md`](spec/tech-spec/00-index.md))
- How complete each part is: [`STATUS.md`](STATUS.md)
- UI rules (required reading before changing a screen): [`spec/tech-spec/11-ui-conventions.md`](spec/tech-spec/11-ui-conventions.md)

## Stack

| Part                     | Technology                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------- |
| Web (`apps/web`)         | React 19, Vite, TanStack Router and Query, Tailwind, shadcn/Radix                   |
| API (`apps/api`)         | NestJS on Fastify, Better Auth, Zod                                                 |
| Database (`packages/db`) | PostgreSQL 17 with row-level security, Drizzle ORM and migrations                   |
| Jobs (optional)          | Redis + BullMQ. Without Redis, jobs, SSE and rate limits run inside the API process |
| Monorepo                 | pnpm workspaces, Turborepo                                                          |

## Repository layout

```
apps/
  web/          React app (screens in src/features/*, thin route files in src/routes)
  api/          HTTP API, workers, dev seed CLI
packages/
  contracts/    Zod schemas shared by web and api (filters, lists, forms, endpoints)
  api-client/   Typed client the web app uses
  db/           Drizzle schema, migrations, RLS, dev seed, role bootstrap SQL
  domain/       Money (decimal.js) and formatting
  messages/     ICU catalogs: ba (source of keys) and en
  ui/           Design tokens, primitives, DataGrid, CardList, FilterBar, ListView
  email/        React Email templates
deploy/         Dockerfiles, nginx config, Railway service configs
docs/           Runbook, UI verification notes
spec/           Business and technical specifications
```

## Local setup

### Prerequisites

- **Node 24** (see [`.nvmrc`](.nvmrc)). With nvm: `nvm install && nvm use`. The root `package.json` accepts Node 22, but the
  API and database tests need 24: on 22, Testcontainers fails at import.
- **pnpm 9.15**. With Corepack, `corepack enable` picks the version pinned in `package.json`.
- **Docker** for Postgres (and Redis if you want it). The API and db tests also start Postgres containers through Testcontainers.

### 1. Install dependencies

```bash
pnpm install
```

### 2. Start Postgres

```bash
docker compose up -d postgres
```

On the first start, [`packages/db/bootstrap/00-roles.sql`](packages/db/bootstrap/00-roles.sql) creates the three
database roles and the extensions:

| Role         | Used for                                        | Local URL                                            |
| ------------ | ----------------------------------------------- | ---------------------------------------------------- |
| `app_owner`  | Migrations                                      | `postgres://app_owner:app_owner@localhost:5432/sp`   |
| `app_user`   | The API (no RLS bypass)                         | `postgres://app_user:app_user@localhost:5432/sp`     |
| `app_system` | Cross-firm jobs and the dev seed (bypasses RLS) | `postgres://app_system:app_system@localhost:5432/sp` |

The bootstrap script runs only when the volume is empty. If the roles are missing, recreate the volume with
`docker compose down -v` and start Postgres again. **This deletes all local data.**

### 3. Configure the API

```bash
cp apps/api/.env.example apps/api/.env
```

The defaults work for local development as they are: local file storage under `apps/api/.data/storage`, email written to
the API log, stub billing, the fake document parser, no captcha and no AI. Every optional integration (R2, Resend, Stripe,
Anthropic, VorxOS, Turnstile, Sentry, Redis) is listed and explained in the example file.

### 4. Migrate and seed the database

```bash
pnpm --filter @sp/db db:migrate
```

```bash
pnpm --filter @sp/api db:seed:dev
```

The seed creates one firm with 24 SPs, each with customers. It is safe to run again. All seeded users have the password
`demo-password-123` (local development only):

| Email                 | Role                             |
| --------------------- | -------------------------------- |
| `owner@demo.ba`       | Firm owner                       |
| `racunovodja@demo.ba` | Accountant, assigned to every SP |
| `preduzetnik@demo.ba` | SP user of the first SP          |

### 5. Run the API and the web app

In two terminals:

```bash
pnpm --filter @sp/api dev
```

```bash
pnpm --filter @sp/web dev
```

- API: http://localhost:3001 (`GET /health`, `GET /ready`)
- Web: http://localhost:5173. Vite forwards `/api` to the API, so the session cookie stays on one origin. Set `API_PROXY`
  to point it at another API.

Open http://localhost:5173 and sign in with one of the seeded users.

Invitation and notification emails are not sent locally: with `EMAIL_DRIVER=log` they appear in the API output,
including invitation links.

### Optional: Redis and a separate worker

```bash
docker compose up -d redis
```

In `apps/api/.env` set `REDIS_URL=redis://localhost:6379` and `PROCESS_ROLE=api`, then run the worker next to the API:

```bash
pnpm --filter @sp/api dev:worker
```

### Troubleshooting

| Problem                                                               | Fix                                                                                                                                                              |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port 5173 is taken, or Vite reports a lock held by another dev server | Run `pnpm --filter @sp/web exec vite --port 5174 --strictPort --bypass-lock`. The origin must be in `WEB_ORIGINS` in `apps/api/.env` (5174 and 5175 already are) |
| Sign-in fails with a 403 or an origin error                           | The web origin is missing from `WEB_ORIGINS`, or `API_BASE_URL` doesn't match the URL the browser uses                                                           |
| The API refuses to start                                              | The environment is checked at startup, and the error names the missing or invalid variable. Compare `apps/api/.env` with `.env.example`                          |
| `password authentication failed for user "app_owner"`                 | The role bootstrap didn't run. See step 2                                                                                                                        |
| Tests crash importing `undici`                                        | You are on Node 22. Switch to Node 24                                                                                                                            |
| Stale screens after pulling                                           | Run `pnpm install` again and restart both dev servers                                                                                                            |

## Everyday commands

| Command                             | What it does                                            |
| ----------------------------------- | ------------------------------------------------------- |
| `pnpm typecheck`                    | Type check the whole workspace                          |
| `pnpm test`                         | All test suites (Docker must be running for api and db) |
| `pnpm format` / `pnpm format:check` | Prettier                                                |
| `pnpm build`                        | Production build of every package                       |
| `pnpm check`                        | What CI runs: format check, typecheck, tests, build     |
| `pnpm --filter @sp/db db:generate`  | Generate a migration after changing the Drizzle schema  |
| `pnpm --filter @sp/web routes`      | Regenerate the TanStack Router route tree               |

## Conventions

The short version of [`CLAUDE.md`](CLAUDE.md):

- Code, routes, files, identifiers and comments are in English. Bosnian appears only in the `ba` message catalog and sample data.
- Every visible string is a message key in `packages/messages/src/{ba,en}.ts`. No string literals in the UI.
- Money is a decimal string, never a JS number. Format it with `<Money>` / `formatMoney`.
- Every control comes from `@sp/ui` primitives. Features never import Radix directly or use native controls.
- The selected tab, open drawer and open dialog live in the URL (`?tab=`, `?item=`, `?new=`, `?edit=`).
- Lists are defined once as a `ListDefinition`, which renders as a table on desktop and as cards below 768 px.

## Deployment

Railway services (api, worker, web) are configured in [`deploy/railway`](deploy/railway). The steps and the full list of
environment variables are in [`deploy/railway/README.md`](deploy/railway/README.md). Operating notes (health checks,
logs, backups, restore drill) are in [`docs/runbook.md`](docs/runbook.md). CI is in
[`.github/workflows/ci.yml`](.github/workflows/ci.yml).

A push to `main` deploys to production from GitHub Actions: first `api`, then `web`, once the jobs `check`, `security`
and `images` have passed. Nothing shows on Railway until then; the progress is under Actions on GitHub.

### Turning the tests in CI on and off

The repository variable `CI_TESTS` decides whether `check` runs typecheck, tests and build. It is meant for the phase
without customers, when a fast deploy matters more than a full run.

| `CI_TESTS`              | What runs before a deploy                                                             | Push to live |
| ----------------------- | ------------------------------------------------------------------------------------- | ------------ |
| `off`                   | Secret scan, Docker image builds, migrations on an empty database                     | a few minutes |
| unset, `on`, any other  | The above plus typecheck, all tests and build of the whole workspace                  | about 9 minutes |

Change it on GitHub under Settings → Secrets and variables → Actions → Variables, or from a terminal. The repository
belongs to the `andrey-agenthos` account, so the command needs that account's token:

```bash
GH_TOKEN=$(gh auth token --user andrey-agenthos) gh variable set CI_TESTS --body off --repo andrey-agenthos/agentic-accounting
```

```bash
GH_TOKEN=$(gh auth token --user andrey-agenthos) gh variable set CI_TESTS --body on --repo andrey-agenthos/agentic-accounting
```

To run the full step for one push while the switch is `off`, put `[tests]` in the message of the last commit of that
push. A run that skipped the tests carries a warning that says so.

While it is `off`, a mistake a test would have caught goes straight to production. Set it back to `on` before the
first customer.
