# 91 · Warnings: things the goal did not mention, and current-app traps

## 91.1 Things the goal did not cover (now handled in the spec, or flagged)
1. **SPs that started before onboarding:** the YTD tax and the limit need January-to-now income. The onboarding "Početno stanje" step handles it (05.3).
2. **Closing (odjava) and pausing (mirovanje)** of an SP: they affect contributions and the last month's proration (05.5, 2.3a; decided: prorated by days).
3. **Annual obligations:** Obrazac 1011 by 31 January, the annual return by 31 March, both generated in the MVP (15.5). The official layouts and XML schemas must be fetched at build time.
4. **Average salary publication:** each year someone must enter the new RS average gross salary before January contributions are computed. Without it, the app stops (by design) instead of using an old value (02.1, 18 `salary_config_missing`).
5. **Who files the returns:** the firm e-files 1002/1007 (decided Q-FO-01). The month close must track "Predato" per SP so nothing is filed twice or forgotten.
6. **Treasury account choice** for slips: the current app guesses by bank. With no match it prints a red X. Now a required SP setting (02.6.1).
7. **Cash income** (fiscal device sales) and cash deposits: not covered by statements; covered by the daily cash report in 13.3a (decided Q-MA-03).
8. **Foreign-currency income:** the recognized income amount is the received BAM on the bank date, not the invoice amount. Write-off of FX or fee differences is needed (12.2.5).
9. **Refunds** (customer refunds, supplier refunds) affect income and expenses (12.1.2). Customer refunds go through credit notes and a negative income entry (17.2.5a).
10. **Own-account transfers, owner withdrawals, loans:** the current app books every outflow as an expense. The spec has explicit classes (12.1.2).
11. **Data retention and controller roles** after a firm leaves: decided, 10 years, the firm is the controller (19.6).
12. **Email deliverability:** obligation emails with attachments to 100+ SPs need a verified sending domain (SPF/DKIM/DMARC) per platform, and possibly per firm (custom domain later).
13. **Payment of the app itself:** the firm pays. SP login now exists (01.5) but SPs still do not pay: pricing is per active SP, billed to the firm (19.4). If SPs ever pay themselves, billing needs a second payer model.
14. **Halcom / e-banking batch export** of slips for SPs who pay through e-banking: not in the MVP, but it would save SPs time (later).
15. **Migration:** none. The new app starts empty (decided Q-MI-01), so the opening state in onboarding step 5 must be filled carefully for SPs that start mid-year.
16. **Support tooling:** a platform admin needs a read-only view of a firm for support. The current app has admin impersonation (magic link). With no platform-admin UI in the MVP (Q-T-08), support access is a logged, read-only CLI/DB-role procedure for the platform admin, to be specified before go-live.
17. **Legal disclaimer:** calculations are an aid. The responsibility stays with the accountant (terms of service).

## 91.2 Traps found in the current app (do not copy)
| # | Trap | Spec fix |
|---|---|---|
| 1 | Bracket gaps: income such as 30,000.50 throws `INCOME_ABOVE_CONFIGURED_BRACKETS` | Continuous bounds (02.4) |
| 2 | The salary key named "yearly" holds the monthly average; a hardcoded map ends at 2025 and silently falls back | Explicit key, no fallback (02.1, 02.3) |
| 3 | Expected-income values 30k/50k/60k/100k are hardcoded in code and SQL | Derived from config (02.4) |
| 4 | Taxes/contributions booked as "Direktni operativni troškovi" via a text marker in notes, dated the day the box was ticked; typing a note breaks the link | Typed links, system category, bank date (14) |
| 5 | Matched bank payments never reached the income book | Automatic (13) |
| 6 | Moving a PAID invoice back silently deleted payments and income without confirmation | Guarded transitions (17.1.2) |
| 7 | Two different colour maps for invoice statuses; overdue red hid the real status | One token map; overdue is a badge (21) |
| 8 | Raster PDFs (screenshots) without text | Server text PDFs (17.2.3) |
| 9 | Invoice number uniqueness only in the client | Server-side (17.2.1) |
| 10 | The period filter (this year) hid last year's unpaid invoices | Open ones always included (17.1.3) |
| 11 | A foreign-currency expense without a rate was counted as BAM | Excluded and flagged (14.4) |
| 12 | Payment slips with an empty recipient account (red X) | Blocked until set (02.6.1) |
| 13 | The 1002 PDF page 1 printed blank totals; the title said DL1 for a DL6 sheet | 10.1 |
| 14 | The notification generator lived outside the repo (n8n); the contributions link pointed to the wrong page | In-app engine (18) |
| 15 | The data export omitted the ledger, statements and payments | Full export (19.5) |
| 16 | The trial length was inconsistent (14/15/30) | One config key (19.4) |
| 17 | The statement confirmation queue lived in browser memory | Server-side (11.2) |
| 18 | The shared provider rate limit (10 jobs/min) surfaced as user errors | Server queue (11.2) |
| 19 | The invoice email function did not verify the user or the ownership | Server-side send with ownership (17.2.5) |
| 20 | The base schemas of several tables were not in the repo migrations (drift between branches/environments) | The new app keeps all schemas in migrations |
| 21 | Dates in English were MM/dd/yyyy, including on PDFs | dd.MM.yyyy everywhere (21.2) |

## 91.3 Verify before building (facts from the live staging DB that may differ in production)
- The `tax_steps`, salary, treasury accounts and municipality lists in slice 02 were read from staging on 2026-12-07. Production must be compared before seeding.
- The accountant module (firm, members, fee tables, obligation emails) exists only on the `development` branch and the staging DB, not in production.

## 91.4 Build-time dependencies (not open questions; the builder must get these)
1. **Accountant sign-off on the RS config (02):** rates, revenue codes 712199/712129, DL6 types 046/058, the 2026 average salary, the RS holiday calendar, and the rule that the income tax brackets are not prorated for a first year that starts mid-year (2.3a).
2. **Reference data:** the cleaned activity-code table (03) and the cleaned RS municipality list (02.7), both exported from the current app and reviewed by the accountant.
3. **Official form layouts and XML specs** from Poreska uprava RS: 1007 XML, Obrazac 1011, the annual return (10, 15.5). Golden files that the portal accepted, for the 1002 and 1007 XML tests.
4. **Payment-slip QR format:** tested in at least 3 RS banks' mobile apps before `slip.qr.enabled` is turned on (10.3).
5. **Accounts and keys:** the new VorxOS account and API key, a Resend domain with SPF/DKIM/DMARC, Stripe, and a Cloudflare Turnstile site (Q-AU-01) and a Google OAuth client for sign-in.
6. **Behaviour that changes from the current app on purpose** (do not "fix" it back): a mid-month activity change splits the month by days (the current app applies it to the whole month), due dates move to the next working day, there is a price per active SP, and the merchant dictionary can auto-apply.
