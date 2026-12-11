# 22 · ⚠ PLACEHOLDER: SPs over 100,000 BAM (not in the MVP)

> **Do not build the over-limit processing.** Build only what this file marks **MVP**. Everything else is listed so that the data model does not block it later.

> **2026-12-11:** the Books and PDV rows below are specified in [26](26-bigger-sps-books-and-pdv.md) (proposal): SP categories, the four business books, PDV and income book V2. Detection, warnings and the lock of 22.2 stay for small SPs.

## 22.1 What changes legally when an SP exceeds the limit (to be specified later; config-driven)
| Topic | Small SP (MVP) | Over the limit (later) |
|---|---|---|
| Status | mali preduzetnik | not small; full bookkeeping |
| Income tax | paušal brackets (02.4), monthly on collected income | `rs.income_tax.standard_rate` = 0.10 on profit (income − deductible expenses), annual return with advance payments |
| Expenses | not deductible | deductible: category tax treatment (fully, partly, not deductible) needed |
| PDV (VAT) | not registered | registration over the BiH PDV threshold (`bih.pdv.threshold` = 100,000 KM seed, config; decided Q-LE-02) → invoices with 17% PDV, PDV returns, KUF/KIF books |
| Books | income book (KPR) only | 3-4 books: Knjiga prihoda i rashoda / KPR, Knjiga ulaznih faktura (KUF), Knjiga izlaznih faktura (KIF), Popis stalnih sredstava / other (specified with the accountant in phase 2, decided Q-LE-03) |
| Contributions | base from the average salary | may change (specified in phase 2, decided Q-LE-04) |

## 22.2 MVP behaviour (build this)
1. **Detection:** status `OVER_LIMIT` per 02.2 (the YTD collected income exceeds the config limit).
2. **Warnings before it happens:** 80% / 90% / projection notifications (18).
3. **When exceeded:**
   - A red banner on every screen of that SP: "Preduzetnik je prešao limit od 100.000 KM ({date}). Obrada preduzetnika izvan statusa malog preduzetnika još nije podržana." with a link to an explanation page.
   - Income tax calculation stops at the limit: the obligation for the crossing month and later shows "Nije moguće izračunati: preko limita" (no wrong numbers).
   - Statements, matching, invoices and income book **continue** to work (the data stays correct for later processing).
   - The obligations email for that SP is excluded from "Pošalji svima" with the reason "Preko limita: ručna obrada".
   - The accountant overview shows the badge "Preko limita".
4. **Onboarding:** SPs already in PDV or not small are blocked (05.3).
5. **Data model readiness:** `invoice_line.vat_rate` (nullable), `expense.deductible_share` (nullable), `book_type` on book entries, `sp.tax_regime` enum (`SMALL_LUMP_SUM`, `STANDARD`, reserved), and a per-SP regime history with dates.

## 22.3 Acceptance (MVP part)
- AC-22.1 An income book entry that makes YTD 100,000.01 switches the SP to OVER_LIMIT, notifies A, O and S, and shows the banner.
- AC-22.2 The tax obligation for that month shows the placeholder message, not a number.
- AC-22.3 "Pošalji svima" skips the SP with the reason shown.
