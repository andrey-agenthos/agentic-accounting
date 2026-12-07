# 12.5 · Matching engine: the review queue ("Za potvrdu") and the one-minute workflow

## 12.5.1 Where review items live
- **Per SP:** tab "Za potvrdu" in the SP workspace (badge with the count) and a card on the SP dashboard (slice 07).
- **Per firm:** "Pitanja" inbox across all SPs the member can see, grouped by SP, then by type. This is the accountant's main daily screen (slice 06).
- **For an SP user (new, decided 2026-12-07, Q-T-01):** the SP sees only the review items of their own SP that are addressed to them (for example "Ko je platio ovu uplatu?", a missing document), answered with the same one-click answers. Items that need accountant judgement (tax classification, low-confidence AI items, duplicates) stay accountant-only until the accountant forwards them with "Pitaj preduzetnika". Every answer shows who gave it, and an SP answer is applied under the same rules and confidence checks as an accountant's. The month close (12.5.3) remains the accountant's decision.
- Review items are server-side, persistent, and survive reloads. Each item has `sp_id, line_id(s), type, suggestions[], created_at, assigned_member_id (the SP's assignee)`.

## 12.5.2 Item types and their one-click answers
| Type | Prompt (ba) | Primary button (accepts the top suggestion) | Other options |
|---|---|---|---|
| `IN_MATCH` | "Uplata 1.200,00 KM od ACME. Faktura 2026-014?" | "Da, to je ta faktura" | Druga faktura… · Djelimična uplata · Nova faktura iz uplate · Prihod bez fakture · Nije prihod · Ignoriši |
| `IN_UNKNOWN` | "Uplata bez fakture: 350,00 KM od UPWORK" | "Upiši kao prihod (usluge)" | Poveži s fakturom… · Nova faktura · Nije prihod… · Ignoriši |
| `IN_DIFF` | "Uplaćeno 1.742,00, faktura 1.765,30 (−1,3%)" | "Zatvori fakturu, razlika je provizija" | Djelimična uplata · Druga faktura… |
| `OUT_CATEGORY` | "Plaćanje 45,90 KM: M:TEL. Kategorija?" | the suggested category | category picker · Nije trošak (privatno / prenos / kredit) · Ignoriši |
| `OUT_DUPLICATE` | "Isto kao ručno unesen trošak 'Internet nov.' 45,90?" | "Da, isti trošak" | Nije duplikat, proknjiži |
| `OUT_OBLIGATION` | "Doprinosi: uplaćeno 509,74, za koji mjesec?" | the suggested month | other month · split · not an obligation |
| `OUT_OBLIGATION_DIFF` | "Uplaćeno 500,00, obaveza 509,74" | "Djelimična uplata (ostaje 9,74)" | other month · overpayment to the next month |
| `OUT_DOCUMENT` | "Plaćanje 230,00 Lanaco. Ulazna faktura 1450/26?" | "Da, poveži" | Druga… · Nije |
| `STMT_GAP` | "Nedostaje izvod br. 6 za račun 562-…" | "Učitaj izvod" | "Nije bilo prometa" (marks the period covered) |
| `RATE_MISSING` | "Nema kursa USD za 03.11.2026" | "Koristi kurs od 02.11." | enter a rate manually |

- "Zapamti za slične" is ticked by default on every answer that can produce a rule.
- After answering, the item disappears with an "Poništi" (undo) toast for 10 s, and the next item gets focus.
- **Keyboard flow:** `Enter` accepts, `1-9` picks an option, `J/K` move, `U` undoes. This is required for the 1-minute target.
- **Bulk:** "Prihvati sve predložene (N)" accepts every HIGH item of the current filter in one action (with a confirmation that lists counts by type). Selecting several similar items (same vendor key) and answering once applies to all.
- **Grouping:** items with the same counterparty key and the same suggestion are collapsed ("M:TEL · 3 stavke").

## 12.5.3 Month close checklist (per SP, per month)
A month is "closed" when all of these are green:
1. Statements cover every day of the month for every active account (no gap, slice 11).
2. 0 review items for lines dated in that month.
3. Obligations for that month are computed (contributions; income tax if income > 0).
4. The obligations email for that month was sent (or marked "ne šalje se").
The accountant sees a per-SP progress pill: "Oktobar: 3/4". Closing is automatic when all four are green, and the "Mjesec zatvoren" timestamp is the end point of metric M-1.
Editing data in a closed month (a late statement, an undo) reopens it automatically and notifies the assignee.

## 12.5.4 Test catalogue (must exist as automated fixtures)
The builder must create a fixture set of at least 60 lines covering every CERTAIN condition (IN-C1..7, OUT-C1..8), every review type, and these edge cases:
- the same amount paid twice on the same day to the same vendor (two real expenses, not a duplicate and not an overlap),
- an invoice number substring collision (`14` vs `2026-014` vs `114`),
- a payer that is a shared intermediary (Payoneer) for 2 customers,
- a contribution paid for 3 months at once,
- income tax paid with the wrong period stated,
- a refund from a supplier (IN referencing a previous OUT),
- a customer paying two invoices plus an unrelated amount (no exact combo),
- EUR peg rounding (x.xx5),
- a statement in EUR (foreign-currency account) with lines converted to BAM at the bank date,
- a line in a month with no obligations generated (before the registration date),
- an overlapping statement with different text formatting,
- undo of a split payment,
- a cash withdrawal,
- a payment to the firm for 2 months of fee at once.
Each fixture states the expected class, resolution, effects and evidence.
