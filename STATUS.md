# Build status

Single tracking file for how complete the app is. Updated after every merge or change in state (by Claude, at the end of each step).

## Status rules

| Status | Meaning |
|---|---|
| **Done** | Built, tested, checked in a browser, no mock or stub anywhere in its path. It can be shipped now. |
| **Stub** | Built and working, but a stand-in replaces something real (`/stub`: fake parser, no R2, no Resend, no BullMQ, no payment provider, no AI call) or runs on sample data (`/mock`). Not shippable until the stand-in is replaced. |
| **Needs check** | Built with no stand-in, but not yet shippable for another reason: screens never opened in a browser (`/UI-partial`), config awaiting accountant sign-off (`/draft-config`), or our own layout where an official one is required (`/own-layout`, none left today). |
| **In progress** | A session is working on it now. |
| **Not started** | No code. |

"Done" is never granted out of generosity. If a slice has both a stand-in and an unchecked screen, it shows **Stub** and lists both. Every screen was opened in a browser once (`docs/ui-verification.md`), but create/save flows and several phone layouts were not exercised, a second pass (see `docs/ui-verification.md`) submitted most create/save flows on desktop and several on phone, but none is fully exercised on both widths and in both languages, so every screen stays `/UI-partial`; what remains per screen is listed there under "Still unverified".

- Last updated: 2026-12-08
- Integration branch: `claude/parallel-session-workflow-a06a9c`, pushed to `origin/main` at `49aa89f` (`git@github.com:andrey-agenthos/agentic-accounting.git`, GitHub user `andrey-agenthos`). The local `main` branch is old and not in sync.
- Health of the integration branch: typecheck 9/9 packages green. `pnpm test` passes across the workspace (api 378, plus domain, contracts, db, email, api-client, messages, ui and web suites). Web now has a small test setup. Nothing has been run against a real third-party service.

## 1. Business slices

| # | Slice | Spec | Status | Notes |
|---|---|---|---|---|
| 1 | Auth, sign-up with 6-digit email code, 3-step firm wizard (firm, email import, team), invitations | business 01, 05; tech 04 | Needs check | `/UI-partial`; sign-up/verify/wizard exercised in a browser on desktop (ba), verify screen on phone; Turnstile widget not wired in web (server gate exists); logo upload and JIB duplicate warning omitted; Google sign-up deferred to a follow-up PR |
| 2 | Customers | 16 | Needs check | `/UI-partial` |
| 3 | Invoices part 1 (model, list, drawer, payments, proforma) | 17-1 | Needs check | `/UI-partial` |
| 4 | Invoices part 2 (numbering, PDF, templates, credit notes, sending) | 17-2 | Stub | merged; `/stub` invoice emails go through the dev transport (no Resend); `/UI-partial`; PDF layout not compared to a real invoice sample |
| 5 | Bank statements | 11 | Stub | `/stub` fake VorxOS parser, local/memory storage instead of R2; `/UI-partial` |
| 6 | Matching and review queue | 12.1-12.5 | Stub | `AnthropicAiAssist` built (`AI_DRIVER=anthropic`, tested against a fake client only, never against the real API: needs `ANTHROPIC_API_KEY`); firm-wide "Izvodi" at `/all-statements` (12.5.5: every SP's lines, blocking filter, summary by type, fix sheet, links from overview and send run) merged and pushed to `origin/main`; `/UI-partial` (desktop and phone opened in `ba`; `en` and the accountant role not opened) |
| 7 | Income book | 13 | Needs check | `/UI-partial` (pay-dialog toggle and mobile view never checked) |
| 8 | Expenses and categories | 14 | Needs check | `/UI-partial` |
| 9 | Taxes and contributions | 15 | Needs check | `/draft-config` rates and salaries (Q-RS-05); `/UI-partial` |
| 10 | Forms 1002 and 1007 (XML, PDF), payment slips | 10 | Needs check | Official layouts of 1002 (2 pages), 1007 and the slips are ported from the previous app and the default (`FORMS_LAYOUT=own` selects our own PDF layout); `/own-layout` is gone. Still open: layouts and XML never checked against the real Tax Administration (no XSD or sample, Q-T-10), 1007 XML has no official source, slips have no QR (Q-FO-04); `/UI-partial` |
| 11 | Annual return, form 1011 | 10, 15 | Not started | needs official layouts |
| 12 | Document upload, OCR, credits | 09 | Stub | `/stub` storage (no R2) and OCR (no VorxOS); `/UI-partial` |
| 13 | Notifications | 18 | Stub | `/stub` dev email transport (no Resend); `/UI-partial` |
| 14 | Obligations, monthly email run, service fee | 08 | Stub | `/stub` in-process jobs instead of BullMQ/Redis, dev email transport; `/draft-config`; `/UI-partial` |
| 15 | Accountant overview and SP dashboard | 06, 07 | Needs check | on the real API; `/UI-partial`. Check that no `/mock` is left in `apps/web/src/mock` for these screens |
| 16 | Settings, billing, export, deletion | 19 | Stub | Stripe adapter built and tested against a fake client (Checkout, Portal, quantity sync, signed idempotent webhook, migration 0016); needs Stripe account, price and keys; stub remains the default driver; `/UI-partial` |
| 17 | Calculators | 20 | Needs check | `/draft-config`; `/UI-partial` |
| 18 | Over-100k placeholder | 22 | Needs check | tax stop and over-limit MVP merged (AC-22.1 to 22.3, migration 0012, 256 api tests); banner and badge `/UI-partial`; data-model fields are as reported by the session, not independently verified |
| 19 | Read-only MCP server | tech T-03/T-04 | Needs check | tools generated from `mcp: { expose: true }` reads; per-tool output not tested |
| 20 | Email import setup (firm address, verified senders, status) | business 25.2, 25.3, 25.7, 25.9; tech 12 | Stub | Settings → Email uvoz (OWNER and ACCOUNTANT; switches and change-alias OWNER only); address is `{alias}@{inbound domain}`, alias chosen by the owner plus an overview banner while not ready; migrations 0018, 0019 (alias); api e2e 9 pass. `/stub` fake `EmailIntakeProvider` (no VorxOS R25 yet); held mail "Na čekanju" built (see row 20b); not built: Unassigned screen, test-email helper, owner emails on sender changes, real push of senders to VorxOS; `/UI-partial` (desktop and phone opened in `ba`; `en` and the accountant role not opened) |
| 20b | Held email approval, Pristigla pošta (`/email-inbox`) | business 25.4, 25.9, 25.10, AC-25.2; tech 12.3-12.5, 12.8 | Stub | `email_message` mirror (migration 0022, forced RLS); webhook `POST /api/webhooks/vorxos/email` (signed, idempotent, drops unknown inboxes); operations `email_messages.list|waiting|approve_once|approve_and_add|decline|decline_and_block` (OWNER and ACCOUNTANT, audited; accountant binds only to assigned SPs); list screen with tabs (`emailMessagesListDef`, self-contained and reusable) and detail dialog with the four actions, reached from its own firm menu row (under Čeka vas) and a card in Settings → Email uvoz; held mail is also the Čeka vas email tab (`email_messages.waiting` is its count), overview notice, `email_held` notification (max one per hour); api e2e 15 pass. `/stub` fake `EmailIntakeProvider.decide|syncSender`: VorxOS has no approve/decline endpoint or webhook payload yet (needs V-2, V-4, V-9); `/UI-partial` (desktop, phone and ba opened with the owner; `en` and the accountant role not opened); not built: expiry job (`EXPIRED` after 30 days), `email.max_held` cap, importNow |

## 2. Platform, quality and operations

| Area | Spec | Status | Notes |
|---|---|---|---|
| Security: Turnstile, rate limits, headers, pino, Sentry, hash-chained audit | business 23; tech 10 | Stub | merged; `/stub` Turnstile, Sentry and email run on ports/no-op until real keys are set; ZAP baseline and k6 not run |
| CI workflow, Dockerfiles, Railway config, health endpoint, runbook | tech 10, T-02 | Needs check | merged; api and web Docker images built and run locally; GitHub Actions and Railway never run |
| Cloudflare R2 storage adapter | tech 05, T-14 | Stub | adapter merged, tested against a local S3 fake; `/stub` until a real bucket and keys exist (`STORAGE_DRIVER=r2`); never run against real R2 |
| VorxOS parser/OCR client + webhook | tech 05 §5.4 | Stub | adapter merged, tested against a local fake; `/stub` until an account exists; request/response shapes are assumptions (listed in the session report) to verify against VorxOS docs |
| Anthropic matching AI adapter | business 12.4, T-15 | Stub | adapter merged (`AI_DRIVER=anthropic`), tested with a fake client; never called the real API |
| Redis + BullMQ jobs, worker, SSE pub/sub, rate limiter | tech 05 §5.1, T-20 | Needs check | merged; tested against a real Redis in tests; not run on Railway Redis; worker service not deployed |
| Resend email adapter + React Email templates | T-13 | Stub | merged (`EMAIL_DRIVER=resend`, webhook, suppression list, `packages/email` templates, migration 0015); tested against a local fake; no real account or domain yet |
| Stripe billing adapter + webhooks | business 19.4 | Stub | merged (`BILLING_DRIVER=stripe`, Checkout, Portal, webhook, migration 0016); tested with a fake client and signed fixtures; no real Stripe account, products or keys yet |
| Browser verification and web tests | tech 11, 10 | Needs check | merged; every screen opened once at desktop, most at phone width, three roles, `ba` and `en` (`docs/ui-verification.md`); create/save flows, wizard steps 2-4, upload/OCR and the over-limit banner not exercised; web, messages, ui and api-client now have real tests |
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
| 0015 | email_events (Resend webhook, suppression) | merged |
| 0016 | stripe_billing | merged |
| 0017 | bank_account_kinds (domestic/foreign, IBAN, SWIFT, intermediary bank) | merged |
| 0018 | email_intake (firm address, verified senders; RLS) | merged |
| 0019 | email_intake_alias (owner-chosen address alias replaces the random token) | on branch claude/email-parser-accounting-setup-bd03bc |
| 0022 | email_message (mail that arrived on the firm address and held mail; forced RLS) | on branch claude/clever-sammet-0ab2fb (0020, 0021 are on the registration branch; the number is taken here so both can merge in order) |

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
| 2026-12-09 | "Čeka vas" added: firm menu row with badge, figure strip and tabs (to confirm, duplicates, missing) over the firm-wide open lines; held email and other groups to follow (not merged) |
| 2026-12-09 | "Čeka vas" hub built and merged to main (`b944585`): `action_items.summary|list`, source registry with six sources, tabs only for groups with items, shell banners replaced; api e2e and typecheck green. Spec: business 06.3 and tech 13 define it as all open action items (eight groups, a source registry, read model, no table); open questions Q-CV-01..05 |
| 2026-12-09 | "Čeka vas" polish merged: tab row aligned with the page gutter; strip and tabs hidden when nothing is open; the "nothing waiting" note removed |
| 2026-12-09 | Sidebar is single-context and merged: firm menu (entrepreneur search, recent) or entrepreneur menu (accented header, Documents/Books/Taxes groups); spec UI-10 in tech 11.2. Overlaps the "Rad na mjestu" spec rule that the side menu keeps the entrepreneur (6.7.4, AC-6.21, 11.15): reword when that work lands |
| 2026-12-09 | Registration with email verification built on `claude/email-registration-verification-795a36` (not merged): migration 0020, 6-digit OTP, branded email, firm wizard; api 429+17 tests, typecheck green |
| 2026-12-07 | Over-limit slice merged (`52b9a96`); typecheck green, api 256 pass |
| 2026-12-07 | Status scheme changed: Done = shippable now; Stub and Needs check are separate statuses |
| 2026-12-07 | Security/ops baseline merged (`e1fb27f`); migration renumbered to 0013 against the over-limit snapshot; api 278 tests pass |
| 2026-12-07 | Invoices part 2 merged (`de5fc6f`); migration renumbered 0011 to 0014; api 297 tests pass; no session in flight |
| 2026-12-07 | Integration branch pushed to `origin/main` (`49aa89f`); remote was empty; only that branch pushed |
| 2026-12-07 | Redis adapters on branch claude/redis-adapter-9f373b: BullMQ `Jobs`, worker entrypoint, Redis `EventHub` and `RateLimiter`, selected by `REDIS_URL`; tested on real Redis (Testcontainers). Not yet run against Railway Redis, so BullMQ/Redis stays Stub until then |
| 2026-12-07 | Fourth wave: R2, Anthropic, VorxOS and Redis adapters merged (api 344 tests pass). Resend, Stripe and browser pass stopped by a usage limit and resumed |
| 2026-12-07 | Resend, Stripe and browser pass merged; Stripe migration regenerated against the 0015 snapshot with its RLS re-added; `pnpm test` green across 9 packages; browser pass fixed UI defects (see docs/ui-verification.md). Not yet pushed |
| 2026-12-07 | Fifth wave merged: official 1002/1007 layouts, 1002 XML and RS slips ported from freelancing-app-web (`FORMS_LAYOUT=own` keeps our layout); browser pass 2 submitted most create/save flows on desktop. Typecheck 9/9 and `pnpm test` green in every package. Not yet pushed |
| 2026-12-08 | Side menu restructured (`4dc0a54`): send run reached from the monthly overview; Settings groups Firm/Team/Credits; Statement files under Statements; Contributions and Income tax are separate screens; Forms row removed (forms from each obligation's drawer); Documents/Obligations/Reports hidden; user row opens a menu (account, language, theme, sign out). Typecheck 9/9, taxes e2e 23 pass. Pushed to `origin/main` |
| 2026-12-08 | Calculators redesigned after freelancing-app-web (`bb3fb26`): icon tab cards, inputs left and dark live-results panel right, no Calculate button (debounced live results), shared income/activity/year across tabs; new `packages/ui` calculator primitives; spec 11.10 updated. Checked in a browser on desktop and phone (BA); AC-20.1 to 20.3 match. Typecheck 9/9. Pushed to `origin/main` |
| 2026-12-08 | Calculators open with sample inputs (48 320 / 5 000 / 2 140, as in the previous app) so every tab shows a result; an SP's collected income still replaces the sample income. Checked in a browser (BA, desktop). Pushed to `origin/main` |
| 2026-12-08 | Firm settings restructured: main menu has one Settings row; `/settings/*` has its own second-level menu (Firm: profile + default fee, Bank accounts, Subscription, Team, Credits, Advanced: data export + close firm). `/team` and `/credits` moved to `/settings/team` and `/settings/credits`; spec 11 updated. Checked in a browser (BA, desktop and phone). Typecheck 9/9, web tests 80 pass. Pushed to `origin/main` |
| 2026-12-08 | Send obligations (`/email-run`): breadcrumb back to Monthly overview (keeps the month); the 9 readiness tabs became a compact dropdown with the same coloured dots (`statusTabs.display: 'select'`); unfiltered option reads "Svi preduzetnici" (`statusTabs.allLabel`). Spec 11 updated. Checked in a browser (BA, desktop). Typecheck 9/9, ui 14 and web 80 tests pass. Overview button renamed to "Pošalji obaveze" / "Send obligations" to match the page. Pushed to `origin/main` |
| 2026-12-08 | Bank accounts split into domestic (account number, BAM) and foreign (IBAN, SWIFT/BIC, EUR/USD, bank address, optional intermediary bank) for both SP and firm accounts; spec 11.7, 19.2, 05, 17, tech 11 updated first; migration 0017; statement attribution by number or IBAN; invoice PDF payment block by kind. API tests pass (the hard-coded `2026-12-07` date in `invoices2.e2e` was fixed in a follow-up commit), web 80 pass, typecheck 9/9; checked in a browser (BA, desktop and phone). Pushed to `origin/main` |
| 2026-12-08 | SP invoicing settings UX: template picker with thumbnail cards, invoice colour explained (presets only), logo thumbnail tile, numbering patterns with live examples, `TabbedPage` now scrolls (SP settings and Account were unscrollable); `RadioCard` added to `packages/ui`; spec 17.2.4 and tech 11 updated. Checked in a browser (BA, desktop); the PDF preview iframe was empty on the mock, not verified. Typecheck 9/9, web settings and messages tests pass. Merged to `main`, not pushed |
| 2026-12-08 | Shared tile stat strip (`StatStrip` in packages/ui) replaces the four hand-built figure strips (firm statements, income book, expenses, taxes); spec 11.2 updated; typecheck 9/9 green; merged to local main, not pushed |
| 2026-12-08 | Stat strip reworked to the single segmented card (option A); blocked note is a tinted warning row; spec 11.2 updated; typecheck 9/9 green; merged and pushed to `origin/main` |
| 2026-12-08 | Dashboard full width (no centered max-width); income/expenses cards tinted success/danger, difference follows its sign, limit card warns/dangers; chart bars in money in/out colours; spec 11.10 updated; typecheck 9/9 green; merged to local main, not pushed |
| 2026-12-09 | Spec for importing statements and invoices from email through VorxOS added (business 25, tech 12; touches business 09, 11, 18, 90 and tech 00, 90). Spec only, nothing built. Needs VorxOS R25 (merged to `vorxos-services` `main`) release A before the app can integrate. Provider choice (Resend now, Cloudflare Email Routing later) is a VorxOS decision and stays open. Merged and pushed to `origin/main` |
| 2026-12-09 | VorxOS local fallback: on a localhost `API_BASE_URL` no `webhook_url` is sent and local-storage files go inline as base64, so results are polled and no tunnel is needed; 2 new adapter tests (17 pass), typecheck green. On branch `claude/app-status-overview-9746fa`, not merged |
| 2026-12-09 | Fixed API startup crash `FST_ERR_CTP_ALREADY_PRESENT`: the VorxOS webhook scope now calls `removeAllContentTypeParsers()` before adding its raw-body JSON parser (same as the Resend and Stripe webhooks). Not verified by a boot or tests yet. Merged to local `main`, not pushed |
| 2026-12-09 | Email import setup on branch claude/email-parser-accounting-setup-bd03bc: Settings → Email uvoz (address, senders, auto-scan, pause, replace address, status card) and overview banner, on a fake provider until VorxOS R25 release A. Typecheck 9/9; api e2e 7, db, contracts, messages, web tests pass. Checked in a browser (BA, desktop and phone). Not merged |
| 2026-12-09 | Firm email address is now `{alias}@{inbound domain}` with an owner-chosen alias (spec 25.2 updated, migration 0019 renames `address_token` to `alias`); "Replace address" became "Change address". Typecheck and api e2e (9) green; dialog not re-checked in a browser. Not merged |
| 2026-12-09 | Held email approval (Pristigla pošta, Na čekanju) built on `claude/clever-sammet-0ab2fb` (not merged), on top of the removal of the "at least one verified sender" rule (unknown senders are held, as in VorxOS). Migration 0022, webhook, six operations, list screen, badge and overview notice, `email_held` notification. Typecheck 9/9; api 444 tests, db 8, web 90 pass. Checked in a browser against a fake provider (approve and add, decline and block, phone). Needs from VorxOS: approve/decline calls and the `EMAIL_*` webhook payload (tech 12.6 V-2, V-4, V-9). |
| 2026-12-09 | Local API dev port moved from 3000 to 3001 (`.env.example`, Vite proxy default, README, launch config) because 3000 clashed with another local dev server; container port stays 3000. Merged to local `main`, not pushed. Restart a running `pnpm --filter @sp/web dev` to pick up the new proxy target |
| 2026-12-09 | Spec "Rad na mjestu" (working in place): firm screens never send the member into an SP workspace; entrepreneur panel and in-place tasks (business 6.7, tech 11.15; notes in business 6.2, 6.3.4, 12.5.5, tech 13.3; Q-WP-01..06). **Approved 2026-12-09 (all Q-WP defaults accepted); implementation started: panel, task host, firm params, invoice/expense from a line, action-item links done; breadcrumb back from the SP page and e2e AC-6.14..6.21 open. Typecheck and web/ui tests green; not exercised in a browser yet.** On branch `claude/workspace-navigation-flow-3e501d`, not committed |
| 2026-12-09 | Notifications stay on firm screens: a firm member's click (and email link) on an SP notification opens the entrepreneur panel with the fixing task over Obavještenja (`firmActionUrl`, UI-09); held mail opens Čeka vas → email; Obavještenja is news only (no manual "done", no Rokovi/Kritično tabs; `DONE` = system-resolved "Riješeno"); Pristigla pošta got a firm menu row. Specs business 18.4, tech 11.2, 11.15. Typecheck 9/9; contracts, messages, web 105 and api e2e (notifications, action items, email intake: 39) pass; clicks checked in a browser (BA, desktop) against the old API, so the new server-side links are covered by tests only. Merged to `main` and pushed |
| 2026-12-09 | "Čeka vas" figure strip removed: group tabs sit next to the title after the separator (new `ListView` `tabs` slot, `ListTabs`), each count a `CountBadge` in the group's severity tone; "Čeka preduzetnika" is a muted link after the tabs (Q-CV-01). Specs business 6.3.3, tech 11.10, 13.5. Typecheck 9/9; checked in a browser (BA, desktop and 375 px, light). Merged to `main` and pushed |
| 2026-12-09 | Firm Izvodi (`/all-statements`) summary strip removed: the Za pregled and Čeka preduzetnika tabs carry their counts as coloured `CountBadge`s (`ListView` `tabCounts`); the by-type breakdown and blocked-SP note are gone (type via the filter). Specs business 12, tech 11.10. Typecheck 9/9; checked in a browser (BA, desktop). Merged to `main` and pushed |
| 2026-12-09 | "Čeka vas" tabs are modules, not groups: Izvodi (confirm + duplicates + missing), Pošta, Slanje, Rokovi, Limit, Biro; no "Sve" tab and no "Čeka preduzetnika" link out of the page. Izvodi lists every open line, the member's first, then the ones forwarded to the SP (Status filter, two built-in views); old `?tab=confirm` links open Izvodi. No contract or API change. Specs business 6.3, tech 11.10, 13.5. Typecheck 9/9, web 105 and messages tests pass; checked in a browser (BA, desktop). Landed in `0d1b1b1` and pushed to `main` |
| 2026-12-09 | SP dashboard redesign: colour moved from card backgrounds onto icon chips (new `IconChip`, `Select` `icon` slot in `@sp/ui`); KPI `MetricCard`s with share-of-income line; icon in every card title; attention rows with severity chips, chevron and count badge; Outstanding as one segmented ageing bar; ghost-bar and icon empty states with calls to action; month select now 36 px like the buttons (also firm overview and email-run); "New invoice" the single primary. Spec tech 11 (Dashboard). Typecheck 9/9, ui, web and messages tests pass; checked in a browser (BA, desktop, empty-data month; phone and populated month not checked). Committed on `main` (`53eb488`), not pushed |
| 2026-12-09 | Serbian (`sr`) as a third UI language (catalog, `LOCALES`, language picker in the user menu, migration 0023 widens `user_settings.language`); Tabula logo mark in the sidebar; firm name from `me.active` instead of a fixed string; overview first in the firm menu; one shared segmented tab strip in `@sp/ui` (white lifted selected tab, spec tech 11 updated). Typecheck 9/9; committed and pushed to `origin/main` |
| 2026-12-10 | Demo data and obligations email: `db:seed:demo-statements` seeds 3 months of statements, the income book and SP profiles for the demo firm, and makes 20 SPs ready to send (review lines decided, contact, address, municipality code, public-revenue account, November obligations). Obligations email: the lines are a table (HTML, aligned plain text, preview via new `MessageBody`), with `Uplatnice_{SP}_{YYYY-MM}.pdf` attached (contributions and income tax; no slip for the bureau fee) through the `OBLIGATION_ATTACHMENTS` port; the preview lists files with `AttachmentList` (type icon, name, size). The send-to-all dialog shows the KM total (was `[object Object]`) and a masked sample email. Detail drawers widened to 440/560/720 px. Specs tech 11.8. Typecheck 9/9; api obligations/taxes, web, ui, email and messages tests pass; checked in a browser (BA, desktop). Pushed to `main` (`e310324`) |
| 2026-12-10 | Obligations email attachments complete: besides `Uplatnice_{SP}_{YYYY-MM}.pdf`, `Obrazac_1002_{YYYY-MM}.pdf`, `Obrazac_1007_{YYYY-MM}.pdf` and `Obrazac_1002_{YYYY-MM}.xml` (`attachXml`, on by default until the settings slice supplies `email.attach_xml`). `FormsService.emailFilesForMonth` replaces `slipsForMonth`; previews record no generated document. API obligations/taxes 70 and web 108 tests pass; checked in a browser (BA, desktop). Pushed to `main` (`d60cfc1`) |
| 2026-12-10 | Tabula logo 3b ("Ćelija"): a square with a lowercase t cut through it and an amber dot; `public/brand` holds the mark and mark + "tabula" in dark and light (word outlined from Inter 400); favicon, sidebar and every signed-out screen (login, signup, verify, invite, onboarding) use it. Checked in a browser except onboarding; typecheck green; committed to `main` (`c25ec70`), not pushed |
| 2026-12-10 | Review item drawer reordered (decide first): warning `Callout` for "blocks sending", suggestions first with the confidence figure plus an `InfoTip` explaining it, then "Faktura nedostaje" (Napravi fakturu, Učitaj fakturu with kind preset to issued invoice) and "Nisam siguran" (Pitaj preduzetnika) side by side, "Drugačiji odgovor" and "Detalji transakcije" folded, footer only "Ignoriši". New `@sp/ui` primitives `Callout`, `InfoTip`, `Disclosure`; spec tech 11.8 and 11.11 updated. Typecheck 9/9; messages, ui, web tests pass; checked in a browser (BA, desktop only, phone and `en` not opened). Committed to `main`, not pushed |
| 2026-12-10 | Review decisions show a "Odluka je sačuvana · Poništi" toast for 7 s (`UNDO_TOAST_MS` in `apps/web/src/shared/config.ts`, override with `VITE_UNDO_TOAST_SECONDS`; a per-firm setting is left to the settings slice). The toast button rolls the decision back from anywhere, using the version the decision returned; business 12.5.2 updated (was 10 s). No confirmation dialog on accept (by design, one click per line). Typecheck 9/9; checked in a browser (accept, then undo from the toast, BA, desktop). Not committed |
| 2026-12-10 | DataGrid empty and load-error state: an overlay on the visible table area below the header instead of a row as wide as all columns, so it stays centred on wide tables (monthly overview); spec tech 11.4 updated. ui typecheck green; checked in a browser (overview, BA, desktop). Pushed to `main` |
