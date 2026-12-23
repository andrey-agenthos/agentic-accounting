# 90 · Questions and decisions

> All product questions were asked and answered on 2026-12-07. The technical interview the same day added the rows `Q-T-*` below (SP login in the MVP and its consequences); the four sub-questions Q-T-01 to Q-T-04 were answered with **defaults** and can be changed by the product owner. Otherwise there are **no open product questions**. IDs are referenced from the slices.
>
> What remains are **build-time dependencies**, not decisions. Each one is listed in 91 and in its slice:
> - An accountant signs off the RS config values (02) and the activity-code and municipality data (03, 02.7).
> - The builder fetches the official 1011, annual-return and 1007 XML layouts from Poreska uprava RS (10, 15.5).
> - The builder confirms the payment-slip QR format with the RS banks (10.3).

## Decided
| ID | Answer | Date |
|---|---|---|
| Q-SC-01 | Freelancers (ugovor o djelu) and FBiH/BD are dropped. MVP = RS small SPs only, and the freelancer calculators are dropped too. | 2026-12-07 |
| Q-ST-01 | VorxOS ("WorksOS" in the goal) is the single provider for statement **and** invoice/bill parsing. The new app gets **its own VorxOS account and API key**, separate from the current app. | 2026-12-07 |
| Q-MA-01 | The income book is always automatic, with no per-SP switch. Everyone sees the automatic entries ("Automatski upisano" feed) and can react: "Nije u redu" undoes them. | 2026-12-07 |
| Q-IN-01 | Invoices can be emailed to customers from the app, with a monthly quota (and payment reminders). | 2026-12-07 |
| Q-FE-01 | The service fee is charged in arrears (the previous month). | 2026-12-07 |
| Q-DS-01 | The figures typeface is the same as the current app: JetBrains Mono, used consistently everywhere. | 2026-12-07 |
| Q-MA-03 | Cash sales exist: a daily fiscal cash report entry (and a month grid) in the income book. A later cash deposit links to those entries and is never income again (13.3a). | 2026-12-07 |
| Q-MI-01 | No migration. The new app starts empty; the onboarding opening state covers mid-year starts (23.8). | 2026-12-07 |
| Q-RS-06 | Due dates on weekends and RS holidays move to the next working day (`rs.contributions.due_shift = next_business_day`, holiday calendar in config). | 2026-12-07 |
| Q-RS-05 | RS rule values (revenue codes 712199/712129, DL6 046/058, average salary, minimum tax off) stay as in the current app; an accountant signs off the config before go-live. | 2026-12-07 |
| Q-BI-01 | Price per active SP per month, no plan tiers or SP cap, unlimited seats. The amount is a config value set before launch. Allowances (statements, scan credits, invoice emails) are per active SP and pooled per firm. Also settles Q-BI-02. | 2026-12-07 |
| Q-BI-03 | Trial: 14 days, up to 3 SPs, no card. | 2026-12-07 |
| Q-OC-01 | 1 credit = 1 page. A monthly allowance per active SP (seed 20) plus packs the firm can buy. The cost is shown before every scan. Also settles Q-OC-03. | 2026-12-07 |
| Q-FO-01 | The firm e-files 1002/1007 with the per-SP XML. The SP email has the slips plus the forms for information. | 2026-12-07 |
| Q-IN-04 | Credit notes (knjižno odobrenje) are in the MVP, with their own number series (17.2.5a). | 2026-12-07 |
| Q-MA-04 | Customer refunds create a negative income book entry, via a credit note (17.2.5a). | 2026-12-07 |
| Q-FE-02 | The service fee is charged for paused SPs too. | 2026-12-07 |
| Q-AC-01 | Activity codes come from the current app's table, cleaned and reviewed by an accountant. | 2026-12-07 |
| Q-PR-01 | Price: 15 BAM per active SP per month (`billing.price_per_active_sp`). | 2026-12-07 |
| Q-RS-01 | No annual minimum tax true-up (current formula). | 2026-12-07 |
| Q-RS-10 | The first month and every mid-month change of activity type (and pause, closing) are calculated by days for contributions, with a 1002 row per segment. Income tax counts only income collected from the registration day (2.3a). | 2026-12-07 |
| Q-RS-03 | Supplementary and additional activity pay PIO 18.5% only, on a 30% base. | 2026-12-07 |
| Q-RS-04 | Additional activity with the owner employed elsewhere pays no contributions (`ADDITIONAL_EMPLOYED`). | 2026-12-07 |
| Q-RS-07 | The closing month is prorated by days. | 2026-12-07 |
| Q-RS-09 | No contributions during a pause; a partial month is prorated. | 2026-12-07 |
| Q-TX-03 | Obrazac 1011 and the annual tax return are generated in the MVP (PDF + XML), with official layouts taken at build time (15.5). | 2026-12-07 |
| Q-IN-02, Q-IN-03, Q-IN-05, Q-CU-01 | In the MVP: quantity/unit/unit price lines, DRAFT status, an optional fiscal receipt number, and a mandatory JIB for domestic companies. | 2026-12-07 |
| Q-EM-00 | Documents may arrive by email: one private address per firm, verified senders, unverified mail held for approval, SP found from bank account / JIB, otherwise manual assignment. Email log kept 90 days (25). Receiving and parsing run in VorxOS. | 2026-12-07 |
| Q-DS-02 | Each customer has its own document language and number/date format; default EN format for en, BA for ba. | 2026-12-07 |
| Q-IN-06 | 2 PDF layouts + accent colour + logo. | 2026-12-07 |
| Q-MA-05 | The bank date wins over a manual payment date, with a notification. | 2026-12-07 |
| Q-MA-06 | Merchant dictionary entries marked `auto_apply` can book automatically (OUT-C9), with an undo. | 2026-12-07 |
| Q-TX-02 | Overpayments carry as a credit to the next obligation of the same kind. | 2026-12-07 |
| Q-ST-02 | A booked statement can be corrected by re-import with a diff. | 2026-12-07 |
| Q-FO-03, Q-FO-04, Q-ON-01 | In the MVP: 1007 XML, a QR code on slips (format confirmed with the banks at build time), and bulk CSV import of SPs. | 2026-12-07 |
| Q-OC-02 | Monthly scan credits do not roll over (bought packs never expire). | 2026-12-07 |
| Q-MA-07 | The platform pays for AI; it is included in the price. | 2026-12-07 |
| Q-BI-04 | Firms pay by card (Stripe) or by bank transfer, monthly or yearly. | 2026-12-07 |
| Q-LE-01 | 10-year retention; the firm is the controller, the platform the processor. | 2026-12-07 |
| Q-SC-02, Q-SC-03, Q-AC-02 | The labels are "Preduzetnici" and "Kupci". No Cyrillic UI in the MVP. No restricted activity codes. | 2026-12-07 |
| Q-NO-01 | Resend for all email, behind a swappable `EmailProvider` interface. | 2026-12-07 |
| Q-AU-01 | A captcha behind a `CaptchaProvider` interface. Implementation chosen in the tech spec: Cloudflare Turnstile (replaces the reCAPTCHA/hCaptcha idea; free, privacy-friendlier). | 2026-12-07 |
| Q-NF-01 | No virus scan now; an `UploadScanner` hook (no-op) makes it easy to add one. | 2026-12-07 |
| Q-AW-01 | The overview opens on the previous month until its email run is sent. | 2026-12-07 |
| Q-RS-08, Q-FO-02 | Clean the current municipality data (accountant reviews it); golden-file tests for the 1002 XML. | 2026-12-07 |
| Q-LE-02, Q-LE-03, Q-LE-04 | PDV threshold seed is 100,000 KM (config). Books and the contribution base over the limit are specified with the accountant in phase 2 (over-100k). | 2026-12-07 |
| Q-BK-* | **Open (2026-12-11):** bigger SPs, books and PDV. Twelve questions for the accountant (Q-BK-01 to Q-BK-12) and one product question (Q-BK-13) are listed in [26.10](26-bigger-sps-books-and-pdv.md#2610-questions-for-the-accountant-also-in-90-as-q-bk-); the app builds with the defaults stated there. | open |
| Q-T-00 | **SP login is in the MVP**: an SP user gets a full workspace for their own SP, invited only by an accountant or owner, no self-registration. Reverses the earlier "reserved, not built". Read-only for SPs: SP data, bank accounts, activity type, service fee, firm items. | 2026-12-07 |
| Q-T-01 (default) | The SP sees only review items addressed to them; accountant-only items and internal notes are hidden until forwarded with "Pitaj preduzetnika". | 2026-12-07 |
| Q-T-02 (default) | Rules learned from an SP user's decision stay SP-scoped, never count toward FIRM promotion; the accountant can confirm or disable them. | 2026-12-07 |
| Q-T-03 (default) | SP users receive all notifications addressed to their SP, in app and email, per their own preferences. | 2026-12-07 |
| Q-T-04 (default) | SP users are not billing seats; the price stays per active SP (Q-BI-01). | 2026-12-07 |
| Q-T-05 | Source files are uploaded to our own storage first and sent to VorxOS by our worker (changes 11.2). | 2026-12-07 |
| Q-T-06 | The matching engine is internal and in-house for the MVP, behind an interface so it can move into VorxOS later. | 2026-12-07 |
| Q-T-07 | The UI key `ba` maps to BCP 47 `bs-Latn-BA`. | 2026-12-07 |
| Q-T-08 | No platform-admin UI in the MVP: config, activity codes, holidays and packs change through versioned seed files and a CLI. | 2026-12-07 |

## Open (calculators, slice 20.4): build with the default
| ID | Question | Decision |
|---|---|---|
| Q-CA-01 | Add an employee salary calculator (gross ↔ net, employer cost) for bigger SPs with staff? RS: 31 % employee contributions, 8 % tax after the personal deduction; the 2026 deduction and any employer charge are not confirmed. | Not built until the accountant gives the 2026 figures. |
| Q-CA-02 | A late-payment interest calculator for overdue taxes and contributions? | Not built; no official rate found. |
| Q-CA-03 | Paušal ili knjige leaves contributions out (same in both, Q-BK-03) and ignores the cost of keeping books. Right? | Yes; the tab says so. |
| Q-CA-04 | Porez na dobit projects the profit linearly to December and suggests next year's advance as annual tax / 12 (Q-BK-02). | As built; "procjena". |
| Q-CA-05 | Research note (2026-12-15) for Q-BK-09: the BiH PDV threshold has been 100,000 KM since the amendment published 24.11.2023 (Sl. glasnik BiH 80/23); no later change found. The 2026 RS contribution base stays at 70 % (Sl. glasnik RS 114/25 cancelled the rise to 80 %). | Accountant to confirm. |

## Open (email import, slice 25): build with the default
| ID | Question | Decision |
|---|---|---|
| Q-EM-01 | Are emailed invoices and bills scanned automatically (credits spent without the 9.3 confirmation)? | Yes, with a firm switch to turn it off (25.7). Statements always parse. |
| Q-EM-02 | Is email import in the MVP or the first release after it? | MVP. It is the preferred way in. It depends on VorxOS V-1 to V-9 (tech 12.6). |
| Q-EM-03 | Does the address use VorxOS's domain (`in.vorxos.com`) or our own (`in.<app-domain>`)? | Our own domain (VorxOS V-10). Firms and their clients should not see a third-party name. |
| Q-EM-04 | Per-SP addresses later (so banks can send straight to one SP)? | Not in the MVP; the model keeps it possible (R-25.2.4). |

## Open ("Čeka vas", slice 06.3): build with the default
| ID | Question | Decision |
|---|---|---|
| Q-CV-01 | Do lines forwarded to the entrepreneur count as "waiting for you"? | No. They are a muted tile, outside the badge and counts (06.3.1). |
| Q-CV-02 | Can an item be dismissed or snoozed? | No. Items clear only when their cause is gone, so nothing hides a real problem. Revisit if deadlines items prove noisy. |
| Q-CV-03 | Do limit items (80/90 percent, projected over, over) belong here, or only on the SP dashboard and notifications? | Here, in their own group, because a firm has to act (talk to the SP). Drop the group if it duplicates the dashboard card too much. |
| Q-CV-04 | Does the badge count units of work (lines, emails) or rolled-up rows? | ~~Units~~ **Reversed 2026-12-17 (Q-ST-03): tasks**, so a badge always equals the rows behind it (28.6). In Stavke and Dokumenti a row is one unit, so only Mjesec changes. |
| Q-CV-05 | Should SP users get their own "Čeka vas" (documents to send, questions to answer)? | No. They keep "Za potvrdu". A later slice may reuse the same registry with an SP-user scope. |

## Open ("Otvoreno" and a statement on its way, slice 30): built with the default
| ID | Question | Default |
|---|---|---|
| Q-OW-01 | When does the arrival window end? | `notify.stmt_missing_day` (5) of the next month, or `notify.due_days_before` before the legal date at risk, whichever is first |
| Q-OW-02 | Who "expects a statement automatically"? | Any entrepreneur with at least one earlier statement imported by email; no per-entrepreneur switch |
| Q-OW-03 | Tone of "Čeka izvod"? | The existing `waiting` tone |
| Q-OW-04 | Do forwarded lines move out of "Čeka vas" → "Stavke"? | Yes, to "Čeka preduzetnika" → "Stavke" |
| Q-OW-05 | Do the two new children show a number in the menu? | Yes, muted; only "Čeka vas" is toned |

## Decided 2026-12-17 (statuses, badges and action items, slice 28)
| ID | Question | Decision |
|---|---|---|
| Q-ST-01 | Is a task's urgency its deadline, or three severity words? | The deadline ("Rok"). Red means late or failed, nothing else. |
| Q-ST-02 | Does the panel show a four-step tracker or one state pill? | The tracker (`MonthSteps`, a new primitive); the pill stays where there is room for one (tables, cards). |
| Q-ST-03 | Do counts move from units to tasks? | Yes (reverses Q-CV-04). |
| Q-ST-04 | Is "ready to send" a task in "Čeka vas"? | Yes, one row per entrepreneur, with bulk "Pošalji obaveze". |
| Q-ST-05 | Which deadline do Priprema and Slanje use? | The existing `notify.email_run_reminder_day`, shown in firm settings as "Dan slanja obaveza". |
| Q-ST-06 | Pill names "Nije spremno" and "Čeka prijavu"? | As proposed. |

## Decided 2026-12-20 (legal deadlines and routine in "Čeka vas", slice 28.13): all defaults approved
| ID | Question | Decision |
|---|---|---|
| Q-ST-07 | Is a Priprema/Slanje task's deadline the legal due date it puts at risk (supersedes Q-ST-05)? | Yes; the send day stays a target and drives the email run. |
| Q-ST-08 | When does such a task turn amber? | From the send day or `notify.due_days_before` before the legal date, whichever comes first; red only after the legal date. |
| Q-ST-09 | Are entrepreneurs whose only task is "ready to send" one notice line instead of rows (extends Q-ST-04)? | Yes; the line counts as one in the badges. |
| Q-ST-10 | Does the list get an "Iznos" column? | Yes, with "+" when tax cannot yet be computed. |
| Q-ST-11 | Does the tab get the month's name and a progress line? | Yes. |
| Q-ST-12 | Does `missing_statement` get a "Podsjeti preduzetnika" action? | Not in this slice; the sentence only says when a request was sent. |

## Decided 2026-12-15 (access requests, slice 27)
| ID | Question | Decision |
|---|---|---|
| Q-AU-02 | Is owner sign-up open to anyone in the first phase? | No. A firm asks for access, the operator is alerted and approves, and only then can the owner sign up (slice 27). One setting, `registration.mode`, reopens public sign-up. |

Open, build with the default: Q-AR-01 to Q-AR-05 in [27 §27.14](27-access-requests-gated-registration.md).

## Decided 2026-12-09 (working in place, slice 06.7): all defaults approved
| ID | Question | Decision |
|---|---|---|
| Q-WP-01 | Is the entrepreneur panel one drawer shared by every firm screen, or only the drawer of Pregled? | One shared panel, opened from the entrepreneur's name anywhere on a firm screen. |
| Q-WP-02 | Does "Otvori preduzetnika" stay on firm screens? | Yes, as a secondary link only, with a way back to the firm page (R-6.7.3). |
| Q-WP-03 | May a new customer be created from inside the in-place invoice dialog (a dialog over a dialog)? | Yes, and it is the only such case. Without it "invoice from this payment" stops whenever the payer is not yet a customer. |
| Q-WP-04 | Do event notifications (invoice paid, statement parsed) open their record in place too? | Not in the first version; they still open the SP workspace. Only notifications of action-item states open in place. |
| Q-WP-05 | Does the browser's Back close the top layer (dialog, then panel) before leaving the page? | Yes. |
| Q-WP-06 | Is the list of in-place tasks (6.7.3) complete for daily firm work, or should customers, the income book or SP settings also open in place? | The list as written; the rest stays in the SP workspace (6.7.6). |
