# 09 · Uploading existing invoices and bills (OCR via VorxOS) and credits

> Depends on: 11.1 (provider), 16, 17, 14, 19.
> As-is: only expense **receipts** can be scanned (via an n8n webhook calling an LLM), with a monthly quota per plan (free 3; Starter 20/30; Premium 60/150), no cost shown and no confirmation. Issued invoices cannot be uploaded. **New:** both issued invoices (izlazne) and supplier bills (ulazne) can be uploaded. OCR runs through the VorxOS provider (the same provider and the same new-app account as statement parsing, slice 11.1) and **spends VorxOS credits**. The user sees the cost and confirms before every scan. Manual entry is always possible.

## 9.1 Document kinds
| Kind | Where uploaded | Result |
|---|---|---|
| `ISSUED_INVOICE` (an invoice the SP issued outside the app, e.g. older ones or from a fiscal device) | Fakture → "Učitaj fakturu" | An invoice with `source = UPLOADED`, the original file attached, and status ISSUED (or PAID if marked) |
| `SUPPLIER_BILL` (ulazna faktura / račun) | Troškovi → "Učitaj račun", or drag onto an expense | A `supplier_document`, matched to an outflow (12.3.3) or creating a manual (cash) expense |
Accepted files: PDF, JPG, PNG, WebP, HEIC. Max `ocr.max_file_mb` = 10 MB. Max `ocr.max_files_per_batch` = 20.

- **By email (slice 25):** invoices and bills sent to the firm address are scanned automatically (firm switch, Q-EM-01) and land as "Za potvrdu" with the same review form.

## 9.2 Credits
- **Credit unit:** VorxOS credits are bought by the platform. The app keeps its own ledger of credits per **firm**: `credit_ledger(firm_id, at, delta, reason (PLAN_GRANT, PURCHASE, SCAN, REFUND, ADJUSTMENT), document_id, member_id)`.
- Cost per scan: `ocr.cost.<kind>.<pages>` in credits, from config (seed: 1 credit for a 1-page document, +1 per additional page, max `ocr.max_pages` = 5 pages). Decided Q-OC-01: **1 credit = 1 page**. The real VorxOS cost per page is kept only in admin config to watch the margin.
- Monthly grant: `billing.per_sp.ocr_credits_per_month` × active SPs, pooled per firm (granted on the 1st, Europe/Sarajevo). Unused credits expire at month end (`billing.ocr_rollover = false`, decided Q-OC-02). Purchased pack credits never expire and are used after the monthly grant.
- Optional top-up packs bought by the firm OWNER (`billing.ocr_pack.<n>`: credits and price). Decided Q-OC-01: allowance plus packs. **Not sold yet** (decided 2026-12-18): there is no purchase endpoint until packs are a real Stripe purchase on Pretplata; pack credits come only from ledger adjustments until then.
- **Wording (decided 2026-12-18):** the UI never says "kredit". Users see **pages** (stranice): "Skenirane stranice 43 / 60", "Preostalo za skeniranje". The ledger, its reasons and the `credits.*` operations stay internal (API and MCP); there is no Krediti screen. Usage is shown in Pretplata (19.4).
- Statement parsing (slice 11) has its own quota and does **not** use these credits; it has its own pooled allowance (19.4).

## 9.3 Flow (mandatory confirmation)
1. The user picks files. The system counts pages per file (client-side for PDF; images = 1 page).
2. **Confirmation dialog** before any provider call:
   - "Skeniranje 3 dokumenta (5 stranica). Preostalo za skeniranje ovog mjeseca: 42 → **37 stranica**."
   - Options: "Skeniraj (5 stranica)" · "Unesi ručno bez skeniranja" (attaches the files, opens the empty form) · "Odustani".
   - If the balance < cost: "Nemate dovoljno preostalih stranica (potrebno 5, ostalo 2)" and "Nove stranice za skeniranje stižu 1. u mjesecu". Actions: scan only the first N files that fit · enter manually.
   - A member setting "Ne pitaj ponovo za skeniranja do 2 kredita" (per member, off by default). Even then, the cost is shown in the toast.
3. Credits are **reserved** when confirmed (ledger `SCAN` pending) and **refunded** automatically if the provider fails, returns no usable data (no amount or total), or the document is not of the expected type.
   - **A bank statement uploaded as an invoice or bill** (decided 2026-12-22): when the scan says a PDF is not of the picked kind, it is read as a bank statement. If it is one, it leaves Dokumenti, its pages are refunded and it is imported in Izvodi like any uploaded statement (11.2); a file already there is not imported twice. Anything else stays "Neuspjelo".
4. Results open a **review form** prefilled with highlighted fields and confidence markers per field (low confidence = amber outline). Nothing is saved until the user confirms. Side by side with the document image or PDF.
5. On confirm: invoice or supplier document created; the customer or supplier is matched by tax id or name, or created (prefilled, confirm).

## 9.4 Extracted fields
- Issued invoice: number, issue date, due date, customer (name, tax id, address, country), currency, lines (description, qty, unit price, amount), total, notes, payment account.
- Supplier bill: supplier (name, tax id, account/IBAN), document number, issue date, due date, total, currency, PDV amount (informational), suggested category (AI, from the category descriptions), payment reference.
- Validation: the sum of the lines must equal the total (±0.01). If it does not, a warning shows and the total wins.
- Duplicate check: the same supplier + number (or the same customer + number for issued invoices) → "Ovaj dokument je već učitan" with a link. Re-scanning is not charged if the user cancels at the warning, which is shown **before** the provider call when the file hash is identical.

## 9.5 Visibility of cost and limits
- Firm settings → Pretplata → usage: "Skenirane stranice: used / this month's allowance", plus pack pages left when there are any. No Krediti screen and no buy button (decided 2026-12-18, 9.2). Usage by member and SP stays available through the API and MCP (`credits.get`, `credits.ledger`).
- Every scan shows its pages in the document's history ("Skenirano: 2 stranice, Ana, 07.12.2026").
- Notification when the balance < `notify.ocr_low_balance` (seed 10) and when it reaches 0 (slice 18).

## 9.6 Manual entry fallback
Always available, never blocked by credits: the same form, empty, with the file attached. Manual entries look identical to scanned ones afterwards (source "Ručno").

## 9.7 Acceptance
- AC-9.1 No provider call happens without a confirmation showing the exact credit cost (or the member's opt-out within the threshold).
- AC-9.2 A failed or empty scan refunds the credits, and the ledger shows SCAN −2 and REFUND +2.
- AC-9.3 With a 0 balance the user can still upload and enter manually.
- AC-9.4 An uploaded supplier bill with number 1450/26 for 230.00 from Primjer Net links to the outflow line "Primjer Net 1450/26" 230.00 automatically (OUT-C5).
- AC-9.5 Uploading the same PDF twice warns before charging.
