# 90 · Open decisions, defaults assumed, and changes to the business spec

## 90.1 Decisions recorded in the 2026-12-07 interview
| # | Decision | Answer |
|---|---|---|
| T-01 | Repo shape | Commerce monorepo, slimmed (web, api, worker + packages) |
| T-02 | Hosting | Everything on Railway, EU |
| T-03 | API style | Zod operation registry; **MCP in the MVP, built last** |
| T-04 | MCP scope | **Read-only** |
| T-05 | Tenancy | Firm = workspace; RLS on `firm_id`; second restrictive RLS layer on `sp_id` for SP users |
| T-06 | SP access | **Full SP workspace in the MVP; only an accountant/owner can invite** |
| T-07 | Auth | Better Auth, one user table, role per membership |
| T-08 | Grid depth | Commerce DataTable + keyboard cell navigation (no range select/fill) |
| T-09 | Data loading | Server-driven everywhere, cursor pages + virtual scroll |
| T-10 | Settings persistence | Layout in localStorage via one provider **with a replaceable storage adapter**; saved filter views on the server |
| T-11 | Filter builder | Commerce chips + "match any" group |
| T-12 | PDF | `@react-pdf/renderer` for all documents |
| T-13 | Email | Resend; React Email + i18n catalogs; `{{placeholder}}` for user text |
| T-14 | Storage | Cloudflare R2, EU jurisdiction |
| T-15 | AI | Anthropic API direct behind ports; matching engine replaceable by VorxOS later |
| T-16 | Fonts | Inter + JetBrains Mono (business Q-DS-01) |
| T-17 | Visual design | **Fresh design**, not the current app's look, not commerce's look |
| T-18 | i18n | Trimmed port of commerce `packages/messages`; locale tag `bs-Latn-BA` for UI key `ba` |
| T-19 | Upload path | Browser → R2 → worker → VorxOS |
| T-20 | Live progress | SSE over Redis pub/sub |
| T-21 | Money | `numeric(14,2)`, decimal strings, `decimal.js` |
| T-22 | Platform admin | **No UI in the MVP**; seed files and migrations |
| T-23 | Registration (2026-12-15) | Gated by default: `REGISTRATION_MODE=request`. Access requests, an operator alert by email, review through a tokenised link plus a CLI, no admin UI (15) |

## 90.2 Changes this spec makes to the business spec (applied 2026-12-07)
> Applied in business slices 00, 01, 05, 06, 11, 12.4, 12.5, 18, 23, 90 and 91. IDs Q-T-00 to Q-T-04 are recorded in business 90; Q-T-09 to Q-T-11 live only here.
| Business slice | Was | Now |
|---|---|---|
| 01 §1.2, §1.4, §1.5 and 05 | SP login reserved, not built; SP never self-registers | **SP login built with a full own-SP workspace.** Still no self-registration: only accountant/owner invites (04 §4.3). Restricted rows: firm settings, subscription, team, bank accounts, activity type, service fee are read-only for SPs |
| 06, 12.5 | Accountant is the only actor | Actions can come from `sp_user`; the UI shows the actor on every write; matching "learning" must record whose decision it was and whether SP-made rules are SP-scoped by default (business Q-T-02, decided: SP-scoped, never promoted) |
| 11 §11.1 | Browser uploads straight to VorxOS signed URLs | Browser uploads to our R2; the worker sends to VorxOS (05 §5.4). Quota/credit rules unchanged |
| 02 / platform admin | Config managed by a platform admin | No admin UI; config via versioned seed files (02 §2.9). Platform-admin capability in 01.4 is delivered as seed PRs and a CLI |
| 21.1 | Typeface decided | Unchanged. Visual language is a separate, fresh design (09) |
| 23 / 12.4 | Matching in-house | Unchanged for the MVP; additionally the engine sits behind a `MatchingEngine` port so VorxOS can host it later |
| 11, 09 (new 25) | Documents arrive only by upload | Also by email through VorxOS R22/R21. VorxOS assigns the SP within the firm's client group; the app copies the file to R2 as the copy of record after parsing (12 §12.3), not before as in 05 §5.4 |
| 05 §5.1 (new 27) | Owner sign-up is public | Public sign-up is off by default. A firm requests access, the operator approves, the owner signs up through a personal link (15). `REGISTRATION_MODE=open` restores 05 §5.1 |
| 23.6 | "ba" locale | UI key `ba` maps to BCP 47 `bs-Latn-BA`; `ba` itself is Bashkir |

## 90.3 Questions still open (build with the stated default)
| ID | Question | Default until answered |
|---|---|---|
| Q-T-01 | Does the SP see the accountant's internal notes and review-queue items? | Review queue and internal notes are accountant-only; SP sees "needs your input" items addressed to them |
| Q-T-02 | Are rules learned from an SP's decision SP-scoped only, or can they become firm-scoped? | SP-made rules are SP-scoped and never promoted to firm scope automatically; only accountant decisions can be |
| Q-T-03 | Which notifications go to SP users (business 18) | All SP-addressed ones in app and email; accountant digests unchanged |
| Q-T-09 | Dark theme in the MVP? | Tokens support it; shipping it is a design decision (09 §9.3) |
| Q-T-04 | Does billing count SP-user seats? | No: price is per active SP, unlimited seats (business Q-BI-01) |
| Q-T-10 | PDF/XML official form layouts and slips QR format | Partly resolved 2026-12-07: layouts of 1002 and 1007 and the slips ported from the previous app (`apps/api/src/taxes/forms/official`), 1002 XML equals the previous app's. No XSD, no official sample and no QR format available; golden files compare with the previous app's output (`__golden__/old-app-oracle.json`) |
| Q-T-11 | Passkeys | Later; model already supports them |
| Q-T-12 | Do invited accountants and SP users also choose a username? | No: generated from the email, editable in settings; sign-in accepts email or username for everyone |
| Q-T-13 | Should an existing-email sign-up reveal that the account exists? | Yes (clear message plus a sign-in link), protected by Turnstile and rate limits; the alternative is a neutral "check your email" message |

## 90.4 Defaults assumed (not interviewed; change before the first slice uses them)
Node 24, pnpm 10, TypeScript 6, ESLint 10, Vitest 5, Prettier (single quotes, width 100) · UUIDv7 ids · Turnstile for captcha · Sentry for errors · pino logs · k6 for load tests · `file-type` for sniffing · dnd-kit for column reordering · sonner for toasts · react-day-picker for dates · Postgres hash-chained audit table · BullMQ repeatable jobs for schedules · SSE heartbeat 25 s · ZAP baseline on staging weekly · TanStack Router `autoCodeSplitting`.

## 90.5 Risks to watch
1. **Grid scope creep** toward a full spreadsheet (range select, paste, fill). The non-goals in 07 §7.5 are deliberate; changing them means a different library or a much larger build.
2. **SP as a writer** adds conflicting-edit and trust questions to matching and the income book (Q-T-01/02). Keep the actor visible and rules scoped.
3. **VorxOS rate limit** (10 jobs/min platform-wide) bounds statement throughput for a large firm month-end; the queue must show position and ETA.
4. **Official form layouts** are an external dependency for 1002, 1007, 1011 and the annual return; golden tests are only as good as the fetched specification.
5. **Railway single region and one Postgres**: backups and PITR are configured, but a restore drill must be part of go-live.
6. **`react-pdf` fidelity** for dense tax forms; fall back to `pdf-lib` overlay only if an official fillable PDF exists.
