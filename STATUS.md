# Build status

Single tracking file for how complete the app is. Updated after every merge or change in state (by Claude, at the end of each step).

## Status rules

| Status | Meaning |
|---|---|
| **Done** | Built, tested, checked in a browser, no mock or stub anywhere in its path. It can be shipped now. |
| **Stub** | Built and working, but a stand-in replaces something real (`/stub`: fake parser, no R2, no Resend, no BullMQ, no payment provider, no AI call) or runs on sample data (`/mock`). Not shippable until the stand-in is replaced. |
| **Needs check** | Built with no stand-in, but not yet shippable for another reason: screens never opened in a browser (`/UI-unchecked`), config awaiting accountant sign-off (`/draft-config`), or our own layout where an official one is required (`/own-layout`). |
| **In progress** | A session is working on it now. |
| **Not started** | No code. |

"Done" is never granted out of generosity. If a slice has both a stand-in and an unchecked screen, it shows **Stub** and lists both. Today every screen is `/UI-unchecked` and web has no tests, so nothing with a screen is Done yet.

- Last updated: 2026-12-07
- Integration branch: `claude/parallel-session-workflow-a06a9c`, pushed to `origin/main` at `49aa89f` (`git@github.com:andrey-agenthos/agentic-accounting.git`, GitHub user `andrey-agenthos`). The local `main` branch is old and not in sync.
- Health of the integration branch: typecheck 8/8 packages green. Tests: domain 63, contracts 8, db 8, api 344 pass. The `messages`, `ui` and `api-client` suites do not run (vitest missing there). Web has no tests.

## 1. Business slices

| # | Slice | Spec | Status | Notes |
|---|---|---|---|---|
| 1 | Auth, sign-in, firm + SP onboarding, team, invitations | business 01, 05; tech 04 | Needs check | `/UI-unchecked`; no captcha or rate limits yet (secops) |
| 2 | Customers | 16 | Needs check | `/UI-unchecked` |
| 3 | Invoices part 1 (model, list, drawer, payments, proforma) | 17-1 | Needs check | `/UI-unchecked` |
| 4 | Invoices part 2 (numbering, PDF, templates, credit notes, sending) | 17-2 | Stub | merged; `/stub` invoice emails go through the dev transport (no Resend); `/UI-unchecked`; PDF layout not compared to a real invoice sample |
| 5 | Bank statements | 11 | Stub | `/stub` fake VorxOS parser, local/memory storage instead of R2; `/UI-unchecked` |
| 6 | Matching and review queue | 12.1-12.5 | Stub | `AnthropicAiAssist` built (`AI_DRIVER=anthropic`, tested against a fake client only, never against the real API: needs `ANTHROPIC_API_KEY`); `/UI-unchecked` |
| 7 | Income book | 13 | Needs check | `/UI-unchecked` (pay-dialog toggle and mobile view never checked) |
| 8 | Expenses and categories | 14 | Needs check | `/UI-unchecked` |
| 9 | Taxes and contributions | 15 | Needs check | `/draft-config` rates and salaries (Q-RS-05); `/UI-unchecked` |
| 10 | Forms 1002 and 1007 (XML, PDF) | 10 | Needs check | `/own-layout` official layouts and QR slips missing (Q-T-10); `/UI-unchecked` |
| 11 | Annual return, form 1011 | 10, 15 | Not started | needs official layouts |
| 12 | Document upload, OCR, credits | 09 | Stub | `/stub` storage (no R2) and OCR (no VorxOS); `/UI-unchecked` |
| 13 | Notifications | 18 | Stub | `/stub` dev email transport (no Resend); `/UI-unchecked` |
| 14 | Obligations, monthly email run, service fee | 08 | Stub | `/stub` in-process jobs instead of BullMQ/Redis, dev email transport; `/draft-config`; `/UI-unchecked` |
| 15 | Accountant overview and SP dashboard | 06, 07 | Needs check | on the real API; `/UI-unchecked`. Check that no `/mock` is left in `apps/web/src/mock` for these screens |
| 16 | Settings, billing, export, deletion | 19 | Stub | Stripe adapter built and tested against a fake client (Checkout, Portal, quantity sync, signed idempotent webhook, migration 0016); needs Stripe account, price and keys; stub remains the default driver; `/UI-unchecked` |
| 17 | Calculators | 20 | Needs check | `/draft-config`; `/UI-unchecked` |
| 18 | Over-100k placeholder | 22 | Needs check | tax stop and over-limit MVP merged (AC-22.1 to 22.3, migration 0012, 256 api tests); banner and badge `/UI-unchecked`; data-model fields are as reported by the session, not independently verified |
| 19 | Read-only MCP server | tech T-03/T-04 | Needs check | tools generated from `mcp: { expose: true }` reads; per-tool output not tested |

## 2. Platform, quality and operations

| Area | Spec | Status | Notes |
|---|---|---|---|
| Security: Turnstile, rate limits, headers, pino, Sentry, hash-chained audit | business 23; tech 10 | Stub | merged; `/stub` Turnstile, Sentry and email run on ports/no-op until real keys are set; ZAP baseline and k6 not run |
| CI workflow, Dockerfiles, Railway config, health endpoint, runbook | tech 10, T-02 | Needs check | merged; api and web Docker images built and run locally; GitHub Actions and Railway never run |
| Cloudflare R2 storage adapter | tech 05, T-14 | Stub | adapter merged, tested against a local S3 fake; `/stub` until a real bucket and keys exist (`STORAGE_DRIVER=r2`); never run against real R2 |
| VorxOS parser/OCR client + webhook | tech 05 §5.4 | Stub | adapter merged, tested against a local fake; `/stub` until an account exists; request/response shapes are assumptions (listed in the session report) to verify against VorxOS docs |
| Anthropic matching AI adapter | business 12.4, T-15 | Stub | adapter merged (`AI_DRIVER=anthropic`), tested with a fake client; never called the real API |
| Redis + BullMQ jobs, worker, SSE pub/sub, rate limiter | tech 05 §5.1, T-20 | Needs check | merged; tested against a real Redis in tests; not run on Railway Redis; worker service not deployed |
| Resend email adapter + React Email templates | T-13 | In progress | session `resend-adapter` resumed after a usage-limit stop |
| Stripe billing adapter + webhooks | business 19.4 | In progress | session `stripe-adapter` resumed after a usage-limit stop |
| Browser verification and web tests | tech 11, 10 | In progress | session `browser-pass`: partial pass committed on `claude/browser-pass-c04371`, resumed; vitest still missing in 4 packages |
| Fresh visual design, dark theme decision (Q-T-09) | tech 09; business 21 | Not started | |
| Browser check of all screens, mobile layouts | tech 11 | Not started | |
| Web tests; vitest in `messages`, `ui`, `api-client` | tech 10 | Not started | |
| Backups, PITR, restore drill | tech 90.5 | Not started | covered by runbook in `secops-slice` |
| Accountant sign-off of config values | Q-RS-05 | Open | blocks removing `/draft-config` |
| Open product questions Q-T-01 to Q-T-13 | tech 90.3 | Open | built on stated defaults |

## 3. Database migrations

| No. | Name | Branch state |
|---|---|---|
| 0000-0004 | init, rls, great_machine_man, invoices, statements | merged |
| 0005 | matching | merged |
| 0006 | ledger (income book, expenses) | merged |
| 0007 | documents_notifications | merged |
| 0008 | taxes | merged |
| 0009 | settings_calculators | merged |
| 0010 | obligations | merged |
| 0011 | (unused: invoices part 2 was renumbered to 0014 to follow the over-limit and audit snapshots) | none |
| 0012 | over-limit | merged |
| 0013 | audit_chain (hash-chained audit) | merged |
| 0014 | invoices2 (numbering, templates, credit notes, email log) | merged |

## 4. Work in flight

| Session | Branch | Task | State |
|---|---|---|---|
| `invoices2-slice` | `claude/invoices2-slice-a31133` | Invoices part 2 | merged |
| `overlimit-slice` | `claude/overlimit-slice-e23bdd` | Over-limit handling | merged |
| `secops-slice` | `claude/secops-slice-2b0d21` | Security, observability, deploy baseline | merged |

Finished branches are merged into the integration branch only after the user agrees. Merge order and conflict notes go in the log below.

## 5. Log

| Date | Event |
|---|---|
| 2026-12-07 | First wave merged: matching, ledger, documents/notifications |
| 2026-12-07 | Second wave merged: taxes, settings/calculators, obligations; obligations rewired to the real tax calculator |
| 2026-12-07 | Gap review: invoices part 2 partly built, over-100k mostly missing, security/ops not started; third wave started |
| 2026-12-07 | `STATUS.md` created |
| 2026-12-07 | Status rules tightened: Done only when no stub/mock and verified; every slice re-graded to Built with tags |
| 2026-12-07 | Over-limit slice merged (`52b9a96`); typecheck green, api 256 pass |
| 2026-12-07 | Status scheme changed: Done = shippable now; Stub and Needs check are separate statuses |
| 2026-12-07 | Security/ops baseline merged (`e1fb27f`); migration renumbered to 0013 against the over-limit snapshot; api 278 tests pass |
| 2026-12-07 | Invoices part 2 merged (`de5fc6f`); migration renumbered 0011 to 0014; api 297 tests pass; no session in flight |
| 2026-12-07 | Integration branch pushed to `origin/main` (`49aa89f`); remote was empty; only that branch pushed |
| 2026-12-07 | Redis adapters on branch claude/redis-adapter-9f373b: BullMQ `Jobs`, worker entrypoint, Redis `EventHub` and `RateLimiter`, selected by `REDIS_URL`; tested on real Redis (Testcontainers). Not yet run against Railway Redis, so BullMQ/Redis stays Stub until then |
| 2026-12-07 | Fourth wave: R2, Anthropic, VorxOS and Redis adapters merged (api 344 tests pass). Resend, Stripe and browser pass stopped by a usage limit and resumed |
