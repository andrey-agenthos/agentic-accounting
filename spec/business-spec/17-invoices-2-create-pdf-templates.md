# 17.2 · Invoices: create and edit, numbering, PDF, templates, sending

## 17.2.1 Create and edit form
Order of fields:
1. Type: Faktura | Predračun.
2. Kupac (required): type-ahead with inline "Novi kupac". Selecting prefills the currency, payment terms and income column.
3. Broj (required): **auto-filled** from the SP's numbering setting (17.2.2) and editable. Uniqueness per SP + type + year is enforced **server-side** (the current app checks only in the client).
4. Datum izdavanja (default today), Datum dospijeća (default issue + payment terms days). Rule: due ≥ issue; warn if equal ("Rok plaćanja je isti dan").
5. Valuta (default from the customer or the SP's default BAM). For a foreign currency, show the CBBH rate of the issue date and ≈ BAM (display only).
6. Stavke: description (required), quantity (default 1), unit, unit price, amount (computed). Add, remove, reorder (drag). Number inputs use the BiH format (`1.234,56`) with a localized parser that accepts a comma decimal.
7. Vrsta prihoda (income column) default from the customer or SP: usluge / roba / proizvodi / ostalo.
8. Račun za uplatu (payment account): default by customer type (domestic → the default domestic BAM account; foreign → the default foreign account in the invoice currency, else any foreign account). Stored on the invoice.
9. Fiskalni račun broj (only for DOMESTIC_PERSON customers; optional; decided Q-IN-05).
10. Napomena (printed).
11. Jezik dokumenta (ba/en) and Template (default from the SP settings).
- Summary panel (sticky on desktop): total, ≈ BAM, the informational income-tax estimate ("Procijenjeni porez 2%: 24,00 KM", from the first rate bracket).
- Buttons: "Izdaj fakturu" (primary → ISSUED and opens the drawer), "Sačuvaj kao nacrt", "Pregled PDF".
- Convert a proforma: "Napravi fakturu" copies everything, assigns the next invoice number, and sets the proforma to CONVERTED with a link both ways.
- Duplicate: copies the customer, lines and currency with new dates and number.

## 17.2.2 Numbering (SP setting "Numeracija")
- Pattern tokens: `{YYYY}`, `{YY}`, `{N}` (counter, zero-padded to the configured width), plus free prefix and suffix. Seed pattern: `{N}/{YYYY}` with width 3 → `001/2026`. Proforma pattern separate (seed `P-{N}/{YYYY}`).
- The counter resets every year (setting, default yes).
- Next number = highest existing counter for the pattern and year + 1. Gaps are allowed (deleted drafts). Cancelled invoices keep their numbers.
- Migration: an SP's existing invoice numbers are parsed to set the counter (a free-text legacy format keeps working; the trailing number is the counter, as today).
- The matching engine reads the pattern to recognize invoice numbers in bank text (12.1.4).

## 17.2.3 PDF
- **Real text PDF** generated server-side (selectable text, embedded fonts, A4, < 300 KB per page). Today it is a raster screenshot. The same renderer is used for preview, download, email attachment and archive.
- Layout (top to bottom): logo (optional) and issuer block (business name, address, JIB, activity code (optional), email, phone) | document title and number, dates (izdavanja, dospijeća, mjesto izdavanja (optional setting)) | customer block (name, address, city, country, JIB/VAT ID, PDV no) | lines table (Rb., Opis, Kol., Jed., Cijena, Iznos) | totals (Ukupno, ≈ BAM for foreign currency at the issue-date rate if the setting is on) | payment block by the account kind (11.7): domestic → account number and bank; foreign → IBAN, SWIFT/BIC, bank name and address, and the intermediary bank (name, SWIFT/BIC) when set; "Poziv na broj: {invoice number}" optional) | notes | non-VAT note | "Faktura je važeća bez pečata i potpisa" (setting) | footer with page "Strana x od y".
- Multi-page: the table header repeats, and totals and the payment block stay together on the last page.
- Language: labels in the invoice language (ba/en). Number and date format come from the customer's `number_format` (16): default `BA` for ba documents and `EN` for en documents, and each customer can override it (decided Q-DS-02). The figures typeface (21) is the same in both. The app UI itself always uses the user's locale; only the document follows the customer.
- File name: `Faktura-{number}-{customer}.pdf` (sanitized). Proforma: `Predracun-…`.

## 17.2.4 Templates
- **2 layouts** (Klasični, Moderni) × invoice colour (8 presets; a custom hex saved earlier is kept and shown as a ninth swatch, but the UI offers no hex field) + logo (decided Q-IN-06). In settings the layouts are chosen from **thumbnail cards** (a miniature invoice in the chosen colour and logo), never from a name-only list; the colour is described as "the colour of the title, lines and table header". The logo is a square thumbnail tile with a placeholder icon until one is uploaded. The number pattern is a default the SP does not need to touch: the settings show an example of the resulting number next to each pattern. No backgrounds. The current app's 8 themes and 12 backgrounds are not carried over.
- Template, colour, logo, default language, default notes, footer text and the "valid without stamp" line are **SP settings** (persisted), overridable per invoice (persisted on the invoice).
- Live preview in settings with a sample invoice.

## 17.2.5 Sending to the customer (in scope, decided Q-IN-01)
- "Pošalji" opens a dialog: To (customer email, editable, multiple), CC, subject (template `Faktura {number} – {business}`), message (template per language), PDF attached. Reply-To = the SP's business email. The sender display name is the SP's business name via the platform address.
- Server-side send. Logged per invoice (to, at, status, provider id). On success the status becomes SENT. A bounce shows on the timeline.
- Limits: `billing.per_sp.invoice_emails_per_month` × active SPs, pooled per firm (19.4), PDF ≤ 5 MB. A failed send does not count.
- Payment reminder: "Pošalji podsjetnik" on overdue invoices (same mechanism, reminder template).

## 17.2.5a Credit notes (knjižno odobrenje; in the MVP, decided Q-IN-04)
- Action "Knjižno odobrenje" on an ISSUED, SENT, PARTIALLY_PAID or PAID invoice. It creates a document of type `CREDIT_NOTE` that references the original invoice (`credit_of_invoice_id`), copies the customer and currency, and lets the user credit the whole invoice or chosen lines/amounts (never more than the original minus earlier credit notes).
- Own number series `credit_note.number_pattern` (seed `KO-{N}/{YYYY}`), same concurrency rule as invoices (17.2.2). Same templates and server PDF, titled "Knjižno odobrenje", with "Odnosi se na fakturu 042/2026 od 05.11.2026".
- Effect on the original invoice: its open amount = total − payments − credit notes. If that reaches 0 with no payments, the status becomes CANCELLED (shown "Stornirano knjižnim odobrenjem"); with payments, the status is recomputed (PAID if the remaining amount is fully paid).
- **Refund:** if the credited amount was already paid, the credit note shows "Za povrat: 300,00 KM". When the refund leaves the bank, the outflow line is matched as `REFUND_OUT` to the credit note (12.1). That creates a **negative income book entry** dated on the bank date (decided Q-MA-04), which lowers the YTD income, the limit and the income tax from that month on. A refund with no credit note goes to review with the option "Kreiraj knjižno odobrenje".
- Lines of an invoice with payments are still never edited in place. A credit note is the correction path.
- Credit notes can be emailed to the customer (17.2.5, counts toward the quota).
- A credit note can be corrected (pencil in its drawer, the same dialog prefilled) until a refund is booked against it: date, reason and what it credits, with the same limit (the invoice's net plus this note). Its number stays. The invoice is recomputed; one the note had cancelled is `ISSUED` (or `SENT`) again when something is left to pay.

## 17.2.6 Acceptance
- AC-17.2.1 A new invoice on 2026-12-07 for an SP whose last number is 041/2026 auto-fills 042/2026. The first invoice of 2027 auto-fills 001/2027.
- AC-17.2.2 Two members creating an invoice at the same moment can never both save 042/2026 (server error and a re-suggestion).
- AC-17.2.3 The PDF text is selectable, and searching "042/2026" in a PDF reader finds it.
- AC-17.2.4 Changing the template in the SP settings changes the next PDF of every invoice without its own override.
- AC-17.2.6 Invoice 042/2026 for 1,000.00 is paid in full. Credit note KO-001/2026 for 300.00, then a bank refund of 300.00 to the customer: the invoice stays PAID with net 700.00, the income book gets one entry of −300.00 on the refund date, and the YTD income drops by 300.00.
- AC-17.2.7 An unpaid invoice of 500.00 fully credited becomes CANCELLED and drops out of receivables and the dashboard's unpaid total.
- AC-17.2.5 A proforma converted to an invoice shows "Pretvoren u fakturu 043/2026" and cannot be converted again.
