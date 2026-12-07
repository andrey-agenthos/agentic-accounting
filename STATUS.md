# Build status

Single tracking file for how complete the app is. Updated after every merge or change in state (by Claude, at the end of each step).

## Status rules

**Done** means finished for real: built, tested, no mock, stub or fake anywhere in its path, and its screens checked in a browser. Nothing else may be called Done.

Anything with a gap gets a status plus tags saying exactly what is missing:

| Status | Meaning |
|---|---|
| **Built** | code and tests exist, but at least one tag below applies |
| **In progress** | a session is working on it now |
| **Not started** | no code |

| Tag | Meaning |
|---|---|
| `/stub` | a stand-in replaces a real service or adapter (for example the fake statement parser) |
| `/mock` | mock or sample data on a real path |
| `/UI-unchecked` | screens never opened in a browser, or mobile layout not checked |
| `/own-layout` | our own layout where an official one is required |
| `/draft-config` | config values awaiting accountant sign-off |
| `/untested-web` | web code without tests |

Today every screen is `/UI-unchecked` and web has no tests, so nothing with a screen can be Done yet.

- Last updated: 2026-12-07
- Integration branch: `claude/parallel-session-workflow-a06a9c` (not yet merged to `main`)
- Health of the integration branch: typecheck 8/8 packages green. Tests: domain 60, contracts 8, db 8, api 246 pass. The `messages`, `ui` and `api-client` suites do not run (vitest missing there). Web has no tests.

## 1. Business slices

| # | Slice | Spec | Status | Notes |
|---|---|---|---|---|
| 1 | Auth, sign-in, firm + SP onboarding, team, invitations | business 01, 05; tech 04 | Built | `/UI-unchecked` `/untested-web`; no captcha or rate limits yet (secops) |
| 2 | Customers | 16 | Built | `/UI-unchecked` `/untested-web` |
| 3 | Invoices part 1 (model, list, drawer, payments, proforma) | 17-1 | Built | `/UI-unchecked` `/untested-web` |
| 4 | Invoices part 2 (numbering, PDF, templates, credit notes, sending) | 17-2 | In progress | session `invoices2-slice`, migration 0011 |
| 5 | Bank statements | 11 | Built | `/stub` fake VorxOS parser, local/memory storage instead of R2; `/UI-unchecked` |
| 6 | Matching and review queue | 12.1-12.5 | Built | `/stub` AI adapter (no Anthropic call); `/UI-unchecked` |
| 7 | Income book | 13 | Built | `/UI-unchecked` (pay-dialog toggle and mobile view never checked) |
| 8 | Expenses and categories | 14 | Built | `/UI-unchecked` |
| 9 | Taxes and contributions | 15 | Built | `/draft-config` rates and salaries (Q-RS-05); `/UI-unchecked` |
| 10 | Forms 1002 and 1007 (XML, PDF) | 10 | Built | `/own-layout` official layouts and QR slips missing (Q-T-10); `/UI-unchecked` |
| 11 | Annual return, form 1011 | 10, 15 | Not started | needs official layouts |
| 12 | Document upload, OCR, credits | 09 | Built | `/stub` storage (no R2) and OCR (no VorxOS); `/UI-unchecked` |
| 13 | Notifications | 18 | Built | `/stub` email transport in dev (no Resend); `/UI-unchecked` |
| 14 | Obligations, monthly email run, service fee | 08 | Built | `/stub` in-process jobs instead of BullMQ/Redis, dev email transport; `/draft-config`; `/UI-unchecked` |
| 15 | Accountant overview and SP dashboard | 06, 07 | Built | on the real API; `/mock` may remain in `apps/web/src/mock` for other screens; `/UI-unchecked` |
| 16 | Settings, billing, export, deletion | 19 | Built | `/stub` payment provider; `/UI-unchecked` |
| 17 | Calculators | 20 | Built | `/draft-config`; `/UI-unchecked` |
| 18 | Over-100k placeholder | 22 | In progress | tax stop built; the rest in session `overlimit-slice`, migration 0012 |
| 19 | Read-only MCP server | tech T-03/T-04 | Built | tools generated from `mcp: { expose: true }` reads; per-tool output not tested |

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
| 2026-12-07 | Status rules tightened: Done only when no stub/mock and verified; every slice re-graded to Built with tags |
