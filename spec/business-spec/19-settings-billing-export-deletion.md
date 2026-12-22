# 19 · Settings, subscription, data download, account deletion

> Settings exist at three levels: **my account** (member), **firm** (OWNER), **SP** (inside an SP workspace). The user's list (business data, bank accounts, personal info, security, subscription, language, team, notifications, data download, account deletion) is mapped below. Everything is kept.

## 19.1 My account (every member)
| Section | Content |
|---|---|
| Lični podaci | First name, last name, email (change with verification), phone, avatar. |
| Sigurnost | Change password (current + new, min 10, strength; must differ), 2FA TOTP enrol/disable (code required), active sessions with "odjavi sve ostale", login history (last 20). |
| Jezik i izgled | Language ba/en (stored per user, wins over the browser), theme light/dark/system. |
| Obavještenja | The preference matrix (18.3). |
| Moji podaci | Download my personal data (JSON). |
| Brisanje naloga | Delete my user account: blocked for the last OWNER (transfer ownership first). Type "OBRIŠI" to confirm. The member's actions stay in the audit log as "Bivši član". |

## 19.2 Firm settings (OWNER)
| Section | Content |
|---|---|
| Podaci biroa | Name, JIB, address, municipality, email, phone, logo, license number (optional). |
| Bankovni računi biroa | Fee-receiving accounts (used for fee slips and fee detection). Same two kinds and fields as the SP accounts (11.7): domestic (account number, BAM) or foreign (IBAN, SWIFT/BIC, foreign currency, optional intermediary bank). A firm account has no `origin`; it is always manual and can be deleted. |
| Tim | 05.2. |
| Naknade | Default fee, due day, the "charge in advance/arrears" choice, fee slip purpose template. |
| Slanje obaveza | Email templates (subject, body), include arrears, allow sending with open questions, attach XML, SP reminder days, second-recipient policy. |
| Kategorije troškova | 14.2 (firm list). |
| Pravila | Firm-level suggestion rules (12.4.3) view/delete. |
| Krediti | 9.5. |
| Pretplata | 19.4. |
| Preuzimanje podataka | 19.5. |
| Zatvaranje biroa | 19.6. |

## 19.3 SP settings (inside an SP)
| Section | Content |
|---|---|
| Poslovni podaci | Name, JIB, activity code (+ secondary), activity type (dated changes with history), registration date, municipality, address, category and PDV status (dated changes, "Od kog datuma?", slice 26.1; PDV number when in PDV), small-SP status (derived, small SPs only), expected income band, lifecycle (pause/close). |
| Vlasnik | Name, JMBG (masked; reveal is logged), contact email(s), phone, home address. |
| Bankovni računi | Business accounts (add, edit, default, deactivate; delete only while nothing live uses the account, see below), each domestic or foreign with its own fields (11.7), the treasury bank choice for slips. |
| Fakturisanje | Numbering patterns, default payment terms, default income column, template, colour, logo, language, notes, footer, place of issue, "valid without stamp" line, the non-VAT note text. |
| Naknada biroa | Fee schedule (dated), assigned accountant. |
| Automatizacija | Opt-in auto-apply of HIGH per class (12.1.5), SP-specific category extras. The income book is always automatic (no switch). |
| Zapamćeni odgovori | A card in Automatizacija that opens the screen of 12.4.7 (OWNER, ACCOUNTANT). |
| Obavještenja SP-u | Opt-outs for SP emails. |
| Preuzimanje podataka SP-a | 19.5 (single SP). |

**Deleting a bank account** (2026-12-22):
- What keeps an account: a statement that is not deleted, and every document that was ever issued with it as the payment account (invoice, proforma, credit note, uploaded invoice; also a paid, declined, cancelled, converted or expired one), because its PDF prints the account and it can be opened or reissued later.
- What does not: a deleted statement, also before its file is purged, and a draft. A draft goes back to "Zadani račun"; a draft without an account gets the default one (17.2) when it is issued.
- A refused delete says what uses the account and how many (`BANK_ACCOUNT_IN_USE`), opens exactly those statements and invoices, and offers to mark the account inactive right there. An inactive account stays on existing documents and is not offered on new invoices.
- An account that came from a statement (11.7) is marked "Dodat automatski iz izvoda". A foreign one that has only its number can be marked inactive without IBAN and SWIFT; they are required while it is active.

## 19.4 Subscription (the firm pays; decided Q-BI-01: per active SP per month)
- **Price model: per active SP per month.** `billing.price_per_active_sp` = **15.00 BAM** per active SP per month (seed, decided 2026-12-07; config, so it can change without code). An SP is billable in a month if it was ACTIVE on any day of that month (PAUSED, DRAFT, ENDED are not billed). Stripe metered/quantity billing: the quantity is synced daily, invoiced monthly in arrears. Optional yearly prepay with a discount `billing.yearly_discount_pct`.
- No plan tiers and no SP cap. Seats (team members) are unlimited.
- Per active SP, the firm receives monthly allowances (config): `billing.per_sp.statements_per_month` (seed 4), `billing.per_sp.ocr_credits_per_month` (seed 20, 09), `billing.per_sp.invoice_emails_per_month` (seed 50). Allowances are pooled across the firm.
- Optional minimum monthly charge `billing.min_monthly` (seed 0).
- Trial: **14 days, up to 3 SPs** (decided Q-BI-03): `billing.trial_days` = 14, `billing.trial_max_sps` = 3. No card required, full features. Onboarding a 4th SP during the trial prompts to subscribe.
- Payment (decided Q-BI-04): **card via Stripe** (Checkout and the Billing Portal) **or bank transfer**, monthly or yearly. Bank transfer: the platform issues an invoice (PDF, with the platform's bank account and a reference number) at the start of the period, due in `billing.transfer_due_days` (seed 15). A platform admin marks it paid (or it is matched from the platform's own statement). Unpaid after the due date → the same grace period and read-only mode as a failed card. The firm chooses the method on the billing screen and can switch at the next period. Webhooks update the status: `trialing, active, past_due, paused, cancelled`.
- The billing screen shows the expected next charge: active SPs × price, with the list of SPs counted.
- Payment failed: grace period `billing.grace_days` = 7 with banners. Then read-only mode (view and export only, no new bookings or emails).
- Screen: current plan, usage (active SPs, statements, scanned pages from the credit ledger with pack pages shown as "+ N dodatnih stranica, ne ističu" (09), emails this month against the pooled allowances), next invoice, invoices list (from Stripe), change plan, cancel (at period end).

## 19.5 Data download
- SP export (ZIP): CSV/XLSX per entity (customers, invoices + lines, payments, expenses, statements + lines with resolutions, income book, obligations, rules) + PDFs (invoices, income book per year, forms) + original uploaded files. Generated asynchronously, emailed as a link valid 24 h. **Covers everything** (the current export omits the ledger, statements and payments).
- Firm export: all SPs (one ZIP per SP) + firm data + audit log.
- Personal export (19.1).

## 19.6 Deletion
- **End an SP** (OWNER): the SP becomes ENDED and read-only. After `retention.years` (10, the legal bookkeeping retention; decided Q-LE-01) it is purged. Immediate purge is available only for SPs with no booked data (drafts).
- **Close the firm** (OWNER): the subscription is cancelled at period end, and exports are offered. Decided Q-LE-01: the firm stays the controller. SP books and source documents are kept read-only for `retention.years` (10) and can still be exported by the firm OWNER (login keeps working, read-only, no charge). Other data (team, settings, notifications) is purged after `retention.grace_days` (90).
- Personal data of a deleted member is anonymized in the audit log after `retention.member_anonymize_days` (seed 30).

## 19.7 Acceptance
- AC-19.1 The SP export contains every booked statement line with its resolution and links.
- AC-19.2 The last OWNER cannot delete their account. The message explains the ownership transfer.
- AC-19.3 With the plan limit at 10 SPs and 10 active, "Dodaj preduzetnika" shows the upgrade prompt.
