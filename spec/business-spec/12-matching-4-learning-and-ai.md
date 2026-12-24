# 12.4 · Matching engine: learning (rules) and the AI layer

## 12.4.1 What a rule is
`match_rule`:
| Field | Meaning |
|---|---|
| `scope` | `SP` (default; applies to one SP), `FIRM` (applies to every SP of the firm as a **suggestion only**), `PLATFORM` (merchant dictionary, suggestion only) |
| `direction` | IN / OUT |
| `key_type` + `key` | `REVENUE_CODE` (6 digits) > `ACCOUNT` (normalized counterparty IBAN/account) > `NAME_KEY` (12.4.2) > `TEXT_PATTERN` (a normalized substring the user picked, e.g. "naknada za vođenje") |
| `amount_band` | optional `{min, max}`. Learned automatically as observed min/max ×(1 ± 30%) after 3 hits; used for the contradiction check |
| `outcome` | `class` + `category_id` / `customer_id` / `supplier_id` / `income_column` / `obligation_kind` |
| `status` | `TRUSTED` (can auto-apply), `SUGGEST` (never auto), `DISABLED` |
| `confirmations`, `reversals`, `hits`, `last_hit_at` | counters |
| `created_from_line_id`, `created_by` | provenance |

## 12.4.2 Counterparty name key (kept from the current app, improved)
Take `counterparty_name` (else the description). Normalize (lower case, fold diacritics, transliterate). Split on non-alphanumerics, strip digits inside tokens, drop tokens < 3 characters and the stopword list (`matching.name_key.stopwords`: doo, d.o.o, ad, a.d, dd, ltd, llc, gmbh, inc, sarl, pos, card, visa, mastercard, maestro, kartica, placanje, uplata, isplata, transakcija, prenos, nalog, racun, banka, bank, plus city names banja luka, bijeljina, sarajevo, ... (list in config)). Take the first `matching.name_key.tokens` (seed 4) tokens. Example: "GOOGLE *ADS4567 DUBLIN" → `google ads dublin`. A rule key matches a line key when it is equal or a whole-word prefix. The longest match wins.
- **Card purchases (built 2026-12-24).** The bank names the card holder as the counterparty of every purchase and the shop only in the text ("...; TERM:JB393037; DON SERGIO BANJA LUKA,BULEVAR 8,BANJA LUKA,BA; ..."). The key is then the shop, never the holder and never an account; a card purchase whose text names no shop teaches no rule. The lists keep the counterparty as the bank wrote it.

## 12.4.3 How rules are created (learning)
| Human action | Rule created/updated |
|---|---|
| Accept or choose a category/class for an outflow with "Zapamti za slične" ticked (**ticked by default**) | SP rule, key = the best available (code > account > name key), status TRUSTED |
| Link an inflow to a customer's invoice | Customer alias: ACCOUNT (if the line has one) and NAME_KEY → customer. A rule "this payer = this customer" (TRUSTED). |
| Book an inflow as income without an invoice, with remember | SP rule IN → INCOME_NO_INVOICE (+ column, customer) |
| Mark a line as own transfer / owner withdrawal / ignore, with remember | SP rule with that class (ACCOUNT key preferred) |
| "Isti trošak" on a duplicate suggestion | Pair rule: line key ↔ manual expense text key (auto-pair next time, single candidate only) |
| "Nije duplikat, proknjiži" | `allow_recurring = true` on the rule (no duplicate check for this key) |
| Pick a category on a bank line (12.5.2) | SP rule EXPENSE with that category |
| Change the category of an expense from a statement, on the Expenses page or on its bank line | Updates the category of the rule that has its payee; the latest change wins. The Expenses page asks "Primijeniti i na N ranijih stavki?" |
| Undo an AUTO decision | `reversals += 1`; rule status → SUGGEST (stops auto-apply until confirmed again by `matching.rule.reconfirm_count` (seed 1) human acceptance) |
- **Who taught the rule (new, decided 2026-12-07, Q-T-02):** every rule stores `created_by_actor_type` (`member` or `sp_user`). A rule learned from an **SP user's** decision is `SP` scope only and **never counts toward FIRM promotion**; only accountant decisions do. A rule learned from an SP user is shown on the rules screen as "Naučio preduzetnik" and the accountant can confirm it (it then counts as a member decision) or disable it. Undoing an AUTO decision counts the same whoever does it.
- Promotion to FIRM scope: when the same outcome (same category for the same NAME_KEY/ACCOUNT) is learned in `matching.firm_rule.min_sps` (seed 3) SPs of one firm, a FIRM suggestion rule appears automatically. It is never auto-applied for other SPs; it only pre-fills HIGH suggestions. The OWNER can view and delete it.
- One payer mapped to two different customers → the alias becomes `SHARED` (e.g. Payoneer, Wise, PayPal) and is ignored as evidence. The customer must then come from the invoice number or the AI.

## 12.4.4 Platform merchant dictionary
- Admin-managed list `merchant(name_key, display_name, default_category, aliases[])`, seeded with ~200 common RS/BiH and international vendors (telecoms, utilities, fuel, software, ads).
- Gives HIGH suggestions only. Never TRUSTED, never auto.

## 12.4.5 Contradiction check (a rule may not auto-apply when)
- The amount is outside the learned `amount_band`.
- The direction differs.
- The line has a `revenue_code` and the rule's kind conflicts.
- The rule outcome is `CUSTOMER_PAYMENT` but no open invoice qualifies.
- The rule's target (category, customer) has been deleted or archived.
(Built: an archived category or customer. The question then comes without the category.)
→ The decision is downgraded to HIGH review with the reason shown ("Iznos neuobičajen za ovog dobavljača: 1.240,00, obično 40-60").

## 12.4.6 AI layer (assistive only)
> **Architecture note (2026-12-07):** the whole matching engine (deterministic scoring, rules, AI) sits behind one internal interface, so it can later be replaced by an implementation hosted in VorxOS without changing resolutions, the review queue, learning or the income book. The AI provider for the MVP is the Anthropic API, called through a swappable adapter. See tech spec 05 §5.5.

**Used for:**
1. Fuzzy customer resolution: payer name ↔ customer list ("AMAZON EU S.A R.L." ↔ "Amazon Europe"). Output: customer id + score.
2. Class suggestion for unknown lines (expense vs owner withdrawal vs transfer vs loan...).
3. Category suggestion for expenses, given the SP's category list with descriptions (each category has an `ai_description`, as in the current app).
4. Reference extraction from unusual free text (an invoice number written as "rn 14 od 03.11.").
5. A short human explanation of the suggestion (Bosnian).

**Contract:**
- Input: one batch per statement of the unresolved lines only, with minimal fields (date, direction, amount, currency, counterparty name, description, reference), the SP's open invoices (number, customer name, open amount, currency, dates), the customer list (id, name, aliases), the category list (id, name, description), and the class list. **Never send** JMBG, account numbers of private persons, or names of the SP's private contacts beyond the counterparty name on the line.
- Output: strict JSON schema per line: `{line_id, class, class_confidence 0..1, customer_id|null, invoice_ids[], category_id|null, explanation}`. Invalid output → ignored (the deterministic result stands).
- Score mapping: `ai_score = round(class_confidence × matching.ai.max_score)`. AI may add at most `matching.ai.boost` to a deterministic candidate that it agrees with.
- Model and provider: config `ai.model` (default: the latest Claude model available to the platform), `ai.timeout_ms` (seed 20000), `ai.max_lines_per_call` (seed 50). On timeout or error → skip AI, mark `ai_unavailable` on the lines, no user-visible error.
- Cost: AI calls are a platform cost (not credits charged to the firm) in the MVP. Each call is logged with tokens and cost per firm for monitoring (decided Q-MA-07: the platform pays, included in the price per SP).
- AI results are cached per line and re-run only when candidates change.
- AI never creates customers, invoices or categories. It only points to existing ones, or says "novi kupac" (the UI then offers to create one, prefilled).

## 12.4.7 Remembered answers ("Zapamćeni odgovori", per SP)
The screen shows the rules of 12.4.3 in plain words; "pravilo", "ključ", "ishod" and "pogodak" do not appear in the UI. Decided 2026-12-22 after a user could not make sense of "Pravila": it is **not in the menu**. It is opened from the entrepreneur's settings (Postavke preduzetnika → Automatizacija → "Zapamćeni odgovori"), for the OWNER and the ACCOUNTANT only (`review:read`). An SP user sees no link, and the address leads them to the settings.
- **Why this is not left to VorxOS**, which has learned match rules and posting rules of its own: those serve its own matching and journal export, and no VorxOS endpoint was found (checked 2026-12-22) that takes invoices issued in this app. Our matching engine is in-house by decision (Q-T-06), so what it learns has to be seen and corrected here.
- One sentence above the list says what it is: when you resolve a payment from a statement and tick "Zapamti za slične", the app remembers the answer and does the same next time.
- The columns read as a sentence: **Kada** (Stigne uplata od / Platite), **Naziv ili račun**, **Knjiži se kao** (the outcome), **Kategorija** (of an expense); then Kupac, **Šta aplikacija radi** (TRUSTED "Knjiži sama", SUGGEST "Samo predlaže", DISABLED "Isključeno"), how many times, last time, who answered, when remembered. Filters by what the app does, direction, outcome and name.
- Actions: confirm an answer an SP user gave, turn it off or on, delete it. Deleting never changes past decisions; the app asks again next time. Editing the outcome (with the preview "utiče na N stavki na čekanju") and picking a more specific key are not on the screen yet.
- Customer aliases are listed per customer in the customer drawer (slice 16) and on this screen.
- Firm rules: a read-only list at firm level with delete for the OWNER.

## 12.4.8 Acceptance
- AC-12.4.1 Categorizing "Primjer Net d.o.o." once with remember makes the next three lines from Primjer Net AUTO with the same category.
- AC-12.4.2 Undoing one of those AUTO decisions moves the rule to SUGGEST. The next Primjer Net line is a HIGH review, not AUTO.
- AC-12.4.3 A Primjer Net line of 4,800.00 when the band is 40-60 is a HIGH review with the "neuobičajen iznos" reason.
- AC-12.4.4 With the AI provider down, a statement still books: deterministic AUTO lines apply, and the others are reviews without AI suggestions.
- AC-12.4.5 The AI request payload for a statement never contains the SP's JMBG or any private-person account number (automated test on the payload builder).
