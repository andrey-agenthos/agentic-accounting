# 01 · Stack, repository, environments

## 1.1 Stack
| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript 6.x strict + `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` | Same as commerce |
| Runtime | Node 24 LTS (`.nvmrc`, `engines`) | |
| Monorepo | pnpm 10 + Turborepo, exact versions (`.npmrc save-exact`) | Upgrades are their own PRs |
| Frontend | React 19 + React Compiler, Vite SPA, TanStack Router (file routes, typed search params) | Static build served by Railway |
| Server state | TanStack Query | Only cache of server data |
| Client state | Zustand (editor-local only), React Context (shell, permissions, locale) | |
| Forms | React Hook Form + `zodResolver`, schemas from `packages/contracts` | |
| Tables | TanStack Table v8 (headless) + TanStack Virtual | See 07 |
| UI | shadcn/ui on Radix, Tailwind CSS v4, lucide-react, cmdk, class-variance-authority | Visual language: fresh (09) |
| Charts | Recharts via shadcn Charts | Dashboard (business slice 07) |
| Fonts | Inter (text), JetBrains Mono (figures), self-hosted `@fontsource-variable` | Decided Q-DS-01 |
| i18n | `intl-messageformat` (ICU) over bundled catalogs; `packages/messages` check CLI | See 06 |
| Backend | NestJS (latest 12.x) on Fastify 5, ESM, `tsc` build, decorators | One module per business slice area |
| API contracts | Zod 4 schemas + operation registry in `packages/contracts` | |
| API docs | OpenAPI 3.1 generated from the registry | |
| DB | PostgreSQL 17 on Railway, extensions `pg_trgm`, `unaccent`, `citext`, `btree_gin`, `pgcrypto` | |
| ORM | `drizzle-orm` + `drizzle-kit`, migrations reviewed and committed | |
| Cache / queues | Redis + BullMQ (`ioredis`) | Redis never holds source-of-truth data |
| Auth | Better Auth (Drizzle adapter; TOTP, username, emailOTP plugins; Google provider) + own OAuth 2.1 layer for MCP | |
| Email | Resend via `EmailTransport` port, React Email templates | |
| PDF | `@react-pdf/renderer` (worker), `pdf-lib` only to merge or stamp | |
| XML | `fast-xml-builder` + `fast-xml-validator` for forms XML | Layouts from the tax authority's specification |
| Storage | Cloudflare R2 (S3 API, EU jurisdiction) | |
| Billing | Stripe Billing + Customer Portal | |
| AI | `@anthropic-ai/sdk` behind `MatchingAi` port | |
| Captcha | Cloudflare Turnstile | Sign-up, login after 3 failures, reset, resend |
| Observability | Sentry (web, api, worker) + pino JSON logs to Railway | |
| Tests | Vitest, Testing Library, MSW, Testcontainers, Playwright, axe-core | |
| CI | GitHub Actions + Turborepo cache, Railway PR environments | |

## 1.2 Repository layout
```
apps/
  web/        Vite SPA: accountant workspace and SP workspace (one app, role-based shells)
  api/        NestJS (Fastify): REST, SSE stream, MCP endpoint, OAuth for MCP, webhooks (Stripe, Resend, VorxOS)
  worker/     NestJS standalone: BullMQ processors, outbox relay, schedulers
packages/
  contracts/  Zod schemas + operation registry + permission catalog + filter AST schema
  api-client/ Typed client + TanStack Query options generated from the registry
  db/         Drizzle schema, migrations, RLS policies, scoped-transaction helper (`runInScope`), seeds (config, activity codes, holidays)
  domain/     Pure business logic with no I/O: RS tax and contribution formulas, matching scorer, number formats, money. Used by api, worker and web
  ui/         shadcn components, tokens, DataGrid, FilterBuilder, Figure primitives
  messages/   ICU catalogs (ba, en), extraction, check CLI, runtime
  email/      React Email templates, EmailTransport port + Resend adapter
  pdf/        react-pdf templates: invoice, credit note, slips, forms 1002/1007/1011, annual return, exports
  config/     tsconfig, eslint, vitest presets
```
- `packages/domain` is the home of every formula in business slices 02, 12 and 15. It is pure, 100% unit-tested, and has no dependency on Nest, React or the database. Config values are passed in, never imported.
- `api` and `worker` are separate Railway services built from the same code so web traffic and queue load scale independently.
- No `apps/console` in the MVP (decided): platform data is changed through seed files and migrations (see 02 §2.9).

## 1.3 Pinned toolchain (set at bootstrap; exact versions)
Copy the pins of `commerce/package.json` and `apps/admin/package.json` (TypeScript 6.0.x, Vite 8, Vitest 5, ESLint 10 flat config, Prettier 3 with `singleQuote` and `printWidth: 100`, Node 24, pnpm 10.34, Drizzle 0.45.x). Argon2id through `@node-rs/argon2` for passwords when Better Auth is configured with a custom hasher; zxcvbn score ≥ 3.

## 1.4 Railway (EU region only)
| Service | What | Scales |
|---|---|---|
| `web` | Static SPA (Vite build) | CDN-less, small |
| `api` | Nest/Fastify | Horizontal |
| `worker` | BullMQ processors, outbox relay, schedulers | Horizontal, queue-concurrency limits |
| `postgres` | App database, daily backups, PITR 7 days | Vertical |
| `redis` | BullMQ, rate limits, SSE pub/sub, short caches | |

Environments: `production`, `staging`, and Railway PR environments (Postgres seeded from `packages/db` seeds). Separate provider keys per environment (VorxOS, Stripe, Resend, R2, Anthropic). Config is exportable and importable between environments (02 §2.9). Feature flags per firm for AI and auto-apply (stored in Postgres, no external flag service).

## 1.5 Secrets and configuration
- Environment variables validated at boot with a Zod schema (`packages/config/env`); the process refuses to start on a missing or malformed value.
- Secrets live only in Railway variables. Nothing secret reaches the SPA. The SPA gets one public config object (API base URL, Turnstile site key, Sentry DSN, release).
- Column-level encryption key (`PII_ENCRYPTION_KEY`) is read through a `SecretVault` port (AES-256-GCM now, KMS adapter later), see 03 §3.7.
