# 12.1 · Matching engine: principles, line model, pipeline, confidence

> Depends on: 02, 04, 11. Feeds: 13, 14, 15, 17, 18. Read 12.1 to 12.5 together.
> Replaces the current approach (SQL triggers with exact matching only, no AI, review queue in the browser). The parsing provider (VorxOS) only parses. **All matching is internal.**

## 12.1.1 Principles
1. **Deterministic first, AI second.** Hard evidence (numbers, accounts, codes, exact amounts, learned rules) decides. AI only suggests where text is fuzzy.
2. **100% or ask.** A line is applied automatically only when the confidence is `CERTAIN` (defined exactly in 12.1.5). Everything else becomes a review item with the best suggestion pre-filled, so the human answer is one click.
3. **Every answer teaches.** Each human decision creates or strengthens a rule (12.4). The same question is never asked twice for the same pattern.
4. **Everything is reversible.** Any decision (auto or manual) can be undone. Undo reverses all effects (payments, income book entries, expenses, obligation status) and records a "reversed" event that lowers the trust of the rule that caused it.
5. **Idempotent and replayable.** Running the engine twice on the same data gives the same result. Booking never creates duplicates (unique keys on every effect).
6. **Explainable.** Every decision stores the evidence list shown to the user ("Broj fakture 2026-014 u opisu · iznos jednak · uplatilac poznat").
7. **Server-side and asynchronous.** The engine runs as a backend job per statement (and on triggers, 12.1.7). The UI never computes matches.

## 12.1.2 Line classes (what a line *is*)
Every statement line resolves to exactly one class, or to a split of several (12.2.6).

| Direction | Class | Effect when applied |
|---|---|---|
| IN | `CUSTOMER_PAYMENT` | Payment(s) on invoice(s) → invoice PAID or PARTIALLY_PAID → income book entry (slice 13). |
| IN | `INCOME_NO_INVOICE` | Income book entry without an invoice (customer optional). |
| IN | `OWN_TRANSFER_IN` | Nothing (a transfer between the SP's own accounts). |
| IN | `OWNER_DEPOSIT` | Nothing in the books (the owner puts private money in). |
| IN | `LOAN_IN` | Nothing (loan received). |
| IN | `REFUND_IN` | Reduces or reverses a previous expense (linked). Not income. |
| IN | `CASH_DEPOSIT` | Links to cash income already recorded from daily fiscal reports (13.3a, decided Q-MA-03). Never income again. |
| IN | `INTEREST_IN` | Income book, column "financijski prihod". |
| IN | `IGNORE` | Nothing (an explicit human choice). |
| OUT | `EXPENSE` | Expense (category, optional supplier and supplier document). |
| OUT | `CONTRIBUTION_PAYMENT` | Marks contribution obligation(s) paid + expense in system category "Porezi i doprinosi" (slice 14). |
| OUT | `INCOME_TAX_PAYMENT` | Marks income-tax obligation(s) paid + expense in system category "Porezi i doprinosi". |
| OUT | `OTHER_PUBLIC_REVENUE` | Expense in "Takse i naknade" (codes 714-716, municipal fees and similar). |
| OUT | `SERVICE_FEE_PAYMENT` | Marks firm service-fee charge(s) paid + expense in "Knjigovodstvene usluge". |
| OUT | `BANK_FEE` | Expense in "Bankarske provizije". |
| OUT | `OWN_TRANSFER_OUT` | Nothing. |
| OUT | `OWNER_WITHDRAWAL` | Nothing in the books (private withdrawal, cash for private use). |
| OUT | `LOAN_REPAYMENT` | Nothing in the MVP (principal). Interest share is out of scope. |
| OUT | `REFUND_OUT` | Refund to a customer: negative income book entry linked to the credit note (17.2.5a) and the original payment (decided Q-MA-04). |
| OUT | `IGNORE` | Nothing. |

## 12.1.3 Line resolution state
| `resolution` | Meaning | Shown as |
|---|---|---|
| `PENDING` | Not processed yet | grey "Obrađuje se" |
| `AUTO` | Applied by the engine with CERTAIN confidence | green "Automatski" |
| `CONFIRMED` | Applied after a human accepted the suggestion | green "Potvrđeno" |
| `MANUAL` | Applied after a human chose something other than the suggestion | green "Ručno" |
| `REVIEW` | Waiting for a human; has a suggestion | amber "Za potvrdu" |
| `REVIEW_NO_SUGGESTION` | Waiting for a human; no candidate | red "Nepoznato" |
| `SKIPPED_OVERLAP` | Same line already booked from another statement | muted "Dupla stavka" |
| `PARTLY_ALLOCATED` | Linked, but the allocated sum is less than the line amount | amber "Djelimično raspoređeno" |

Stored on the line: `class`, `resolution`, `confidence_band`, `score`, `evidence[]`, `suggestions[]` (top 3), `applied_rule_id`, `decided_by` (user id or `system`), `decided_at`, `effects[]` (ids of payments, income book entries, expenses and obligations it created or changed).

## 12.1.4 Pipeline (per line, in order)
1. **Normalize.** Lower case, fold diacritics, collapse whitespace, transliterate Cyrillic. Build `haystack = counterparty_name + description + reference`.
2. **Extract structured facts (deterministic parsers):**
   - `revenue_code`: `Vrsta prihoda[: ]+(\d{6})` (and the provider field, if present).
   - `obligation_period`: `Period od <date> do <date>`, accepted only if it spans exactly whole months. A multi-month span becomes a list of months (new; the current app accepts a single month only).
   - `payment_reference` (poziv na broj).
   - `invoice_number_candidates`: tokens matching the SP's own numbering patterns (learned from the SP's issued invoice numbers, e.g. `2026-014`, `14/2026`, `F-014`), plus any token of ≥ 4 alphanumerics. Matching normalizes separators (`14/2026` ≈ `14-2026` ≈ `142026` only if unique).
   - `counterparty_account` (normalized IBAN or account number), `counterparty_name_key` (12.4.2).
   - `fee` from the provider field.
3. **Overlap check** (11.5 layer 2) → `SKIPPED_OVERLAP`, stop.
4. **Hard rules (no scoring):**
   - The counterparty account is one of the SP's own accounts → `OWN_TRANSFER_IN/OUT`, CERTAIN.
   - The counterparty account is the firm's fee account (from the firm settings) and an open service-fee charge has the same amount → `SERVICE_FEE_PAYMENT`, CERTAIN (12.3.5).
   - `revenue_code` present → public-revenue path (12.3.2).
5. **Learned rules** (12.4): find the best rule by key priority. A rule with status `TRUSTED` whose outcome is compatible with the evidence → CERTAIN, unless a contradiction check fails (12.4.5).
6. **Candidate generation and deterministic scoring** by direction (12.2 inflows, 12.3 outflows).
7. **AI assist** (12.4.6), only if steps 4-6 found no CERTAIN result: classification, category and fuzzy customer or supplier resolution. Produces suggestions with a capped confidence.
8. **Decide:** CERTAIN → apply effects (`AUTO`). Otherwise → review item with ranked suggestions.
9. **Persist evidence** and emit events (`line.auto_applied`, `line.needs_review`) for notifications and the accountant overview counters.

## 12.1.5 Confidence model
- Each candidate gets a deterministic score `0..100` from evidence weights (tables in 12.2 and 12.3). Weights are config (`matching.weight.*`).
- Bands:
  | Band | Definition | Behaviour |
  |---|---|---|
  | `CERTAIN` | **Only** the explicit CERTAIN conditions listed in 12.2-12.4 are met (a closed list, not a score threshold), **and** no second candidate reaches `matching.ambiguity_floor` (seed 60) | auto-apply |
  | `HIGH` | score ≥ `matching.band.high` (seed 85) | review, pre-selected, included in "Prihvati sve predložene" |
  | `MEDIUM` | score ≥ `matching.band.medium` (seed 60) | review, pre-selected, not in bulk-accept |
  | `LOW` | lower score | review, suggestion shown but not pre-selected |
  | `NONE` | no candidate | review without suggestion |
- AI suggestions are capped at `matching.ai.max_score` (seed 84), so on their own they are never HIGH and never CERTAIN. They can raise a deterministic candidate's score by at most `matching.ai.boost` (seed 10), and only below CERTAIN.
- Config switch `matching.auto_apply_high` (seed `false`): a firm may opt in to auto-apply HIGH, per class. Off by default because the product rule is "100% or ask".

## 12.1.6 Effects (what "apply" does), atomically per line
Inflow to invoice: create `invoice_payment(source=STATEMENT, line_id, amount_in_invoice_currency, amount_bam, paid_at=posted_at)` → recompute the invoice status → create an income book entry (slice 13), always automatic (decided Q-MA-01). It is visible in the "Automatski upisano" feed with an undo.
Outflow to obligation: link the payment to the obligation(s) → recompute the obligation status (PAID / PAID_PARTLY) → create an expense.
Outflow of class `EXPENSE` or `BANK_FEE`: create one expense on the bank date, in the line's currency (12.3.4). *Built 2026-12-22.*
After effects that change collected income, contributions and income tax of that year are recalculated once per statement, or once per decision (15.2).
Every effect carries `line_id` and is reversed when the line's decision is undone or the statement is deleted.

## 12.1.7 When the engine runs
| Trigger | Scope |
|---|---|
| A statement is imported | All lines of that statement, before it is booked. |
| An invoice is created, edited, cancelled or deleted | Pending inflow lines of that SP (last `matching.rematch_window_days` = 180 days). *Built for a confirmed uploaded invoice (2026-12-22): only the lines the new invoice explains change, with no AI call. Since 2026-12-24 a payment that was already decided as income without an invoice counts too: the oldest such inflow of the same customer (by name, invoice number in the text, or the customer on the line) for exactly the open balance becomes the payment of the invoice; its income entry is reversed and written again against the invoice, what the old decision taught is unlearned, and the audit entry is `transaction.rematched`. Not built for invoices made in the form, edited, cancelled or deleted.* |
| An obligation is created or recalculated | Pending outflow lines that are, or would now be, read as paying an obligation. *Built 2026-12-22: no AI call; a line whose decision was undone waits for the human.* |
| A supplier document (ulazna faktura) is uploaded | Booked and pending outflows (last 180 days) for document linking. |
| A rule is created or edited | Pending lines that the rule now covers (preview count first, 12.5). |
| A customer is created or edited (new alias) | Pending inflows. |
| Manual "Ponovo upari" | The SP's pending lines (full pipeline, including outflow duplicates; the current app skipped those). |

## 12.1.8 Booking
**Built (2026-12-22): there is no confirmation step.** After matching, VorxOS is asked whether the statement repeats another one (11.5), outside any transaction, and the statement is booked when it is bookable (11.4), normally within seconds: certain lines act at once, uncertain ones wait in the review queue and act when they are answered. The audit entry `statement.booked` has the system as actor and `automatic: true`. If booking fails, the import is kept and the statement stays `PARSED`.

**Why matching is ours although VorxOS matches payments too (checked in its code 2026-12-22; decision Q-T-06):** VorxOS matches only invoices it read from documents and has no endpoint that takes the invoices issued here; it classifies a contribution or tax payment but does not tie it to an obligation and month; its posting rules assign accounts for a journal export. Duplicate statements are the opposite case: VorxOS has them, so we use them (11.5).

**Statements imported before this** are brought to the same state by an operator command, `pnpm --filter @sp/api statements:backfill` (a dry run; `--apply` writes, `--firm <id>` limits it). It asks VorxOS about duplicates first: statements in an open pair are held and counted in `statements_duplicate`, and without an answer nothing is written for that SP. It is not part of a deploy. It creates missing obligations, books what is bookable, and gives booked statements the expenses they never made. It sends no notifications and makes no AI call, and repeating it changes nothing. A line that looks like a manual expense becomes a question instead of a second expense.

*The earlier design, not built:*
Booking a statement shows a summary before anything is written: counts per class and resolution ("38 automatski · 4 za potvrdu · 1 nepoznato · 2 duple stavke") and the list. The accountant presses **"Potvrdi i proknjiži"**. The preview is computed by the same engine in dry-run mode and stored with a hash. If data changed between preview and confirm, the user sees the new preview. Setting `matching.skip_preview` (per firm, default `false`) books directly once the firm trusts the system.
