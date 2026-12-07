# Build status

Single tracking file for how complete the app is. Updated after every merge or change in state (by Claude, at the end of each step). Status words: **Done**, **In progress**, **Partial**, **Not started**.

- Last updated: 2026-12-07
- Integration branch: `claude/parallel-session-workflow-a06a9c` (not yet merged to `main`)
- Health of the integration branch: typecheck 8/8 packages green. Tests: domain 60, contracts 8, db 8, api 246 pass. The `messages`, `ui` and `api-client` suites do not run (vitest missing there). Web has no tests.
- Not verified anywhere: no screen has been opened in a browser.

## 1. Business slices

| # | Slice | Spec | Status | Notes |
|---|---|---|---|---|
| 1 | Auth, sign-in, firm + SP onboarding, team, invitations | business 01, 05; tech 04 | Done | |
| 2 | Customers | 16 | Done | |
| 3 | Invoices part 1 (model, list, drawer, payments, proforma) | 17-1 | Done | |
| 4 | Invoices part 2 (numbering, PDF, templates, credit notes, sending) | 17-2 | In progress | session `invoices2-slice`, migration 0011 |
| 5 | Bank statements | 11 | Done | fake parser |
| 6 | Matching and review queue | 12.1-12.5 | Done | AI adapter is a stub |
| 7 | Income book | 13 | Done | |
| 8 | Expenses and categories | 14 | Done | |
| 9 | Taxes and contributions | 15 | Done | draft rates need accountant sign-off (Q-RS-05) |
| 10 | Forms 1002 and 1007 (XML, PDF) | 10 | Partial | own layout; official layouts and QR slips missing (Q-T-10) |
| 11 | Annual return, form 1011 | 10, 15 | Not started | needs official layouts |
| 12 | Document upload, OCR, credits | 09 | Done | stub storage and OCR |
| 13 | Notifications | 18 | Done | |
| 14 | Obligations, monthly email run, service fee | 08 | Done | bound to the real tax calculator |
| 15 | Accountant overview and SP dashboard | 06, 07 | Done | on the real API |
| 16 | Settings, billing, export, deletion | 19 | Done | stub payment provider |
| 17 | Calculators | 20 | Done | |
| 18 | Over-100k placeholder | 22 | In progress | tax stop done; rest in session `overlimit-slice`, migration 0012 |
| 19 | Read-only MCP server | tech T-03/T-04 | Done | tools generated from `mcp: { expose: true }` reads |

## 2. Platform, quality and operations

| Area | Spec | Status | Notes |
|---|---|---|---|
| Security: Turnstile, rate limits, headers, pino, Sentry, hash-chained audit | business 23; tech 10 | In progress | session `secops-slice`, migration 0013 |
| CI workflow, Dockerfiles, Railway config, health endpoint, runbook | tech 10, T-02 | In progress | session `secops-slice` |
| Real adapters: Cloudflare R2, VorxOS, Anthropic, Resend, BullMQ/Redis, payment provider | tech 05 | Not started | every external service is a fake or stub today |
| Fresh visual design, dark theme decision (Q-T-09) | tech 09; business 21 | Not started | |
| Browser check of all screens, mobile layouts | tech 11 | Not started | |
| Web tests; vitest in `messages`, `ui`, `api-client` | tech 10 | Not started | |
| Backups, PITR, restore drill | tech 90.5 | Not started | covered by runbook in `secops-slice` |
| Accountant sign-off of config values | Q-RS-05 | Open | |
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
| 0011 | invoices part 2 | reserved, in progress |
| 0012 | over-limit | reserved, in progress |
| 0013 | secops (audit hash chain) | reserved, in progress |

## 4. Work in flight

| Session | Branch | Task | State |
|---|---|---|---|
| `invoices2-slice` | to be reported | Invoices part 2 | running |
| `overlimit-slice` | to be reported | Over-limit handling | running |
| `secops-slice` | to be reported | Security, observability, deploy baseline | running |

Finished branches are merged into the integration branch only after the user agrees. Merge order and conflict notes go in the log below.

## 5. Log

| Date | Event |
|---|---|
| 2026-12-07 | First wave merged: matching, ledger, documents/notifications |
| 2026-12-07 | Second wave merged: taxes, settings/calculators, obligations; obligations rewired to the real tax calculator |
| 2026-12-07 | Gap review: invoices part 2 partly built, over-100k mostly missing, security/ops not started; third wave started |
| 2026-12-07 | `STATUS.md` created |
