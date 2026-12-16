# 17.1 · Invoices: model, statuses, list, status change from the list, detail drawer

> Depends on: 16, 21. Feeds: 12 (inflow matching), 13, 07.
> Goal flow: **the SP (via the accountant) issues an invoice, and the system does the rest** (payment detection, status, income book, tax).

## 17.1.1 Model
`invoice`: `sp_id, type (INVOICE, PROFORMA), number, customer_id, issue_date, due_date, currency, lines[], total, total_bam (at the issue-date rate, display only), income_column, payment_account_id (the SP bank account printed; **stored**, unlike today), language (ba, en), template_id, notes, status, paid_at, paid_amount, open_amount, written_off_amount, source (CREATED, UPLOADED), original_file (for uploaded), fiscal_receipt_number (optional, domestic persons), proforma_id (when converted), created_by, sent_at, cancelled_reason`.
`invoice_line`: `position, description, quantity (default 1), unit (kom, h, usluga, mj, ...; free text with suggestions), unit_price, amount = round2(quantity × unit_price)`. **Change:** quantity and unit price come back (the current app has description + total only). A line with quantity 1 behaves like today. Decided Q-IN-02.
No PDV lines (a small SP is not in PDV). The PDF prints the configurable note `invoice.non_vat_note` (seed "{business} nije u sistemu PDV-a.").

## 17.1.2 Statuses
Stored statuses and colours (tokens in slice 21):
| Status | ba label | Colour token | Set by |
|---|---|---|---|
| `DRAFT` | Nacrt | `status-neutral` | Saved without issuing (kept, decided Q-IN-03; no number until issued) |
| `ISSUED` | Izdata | `status-info` | Issuing (default after create) |
| `SENT` | Poslata | `status-sent` (violet, distinct from info) | Email sent by the app, or set by hand |
| `PARTIALLY_PAID` | Djelimično plaćena | `status-warning-soft` (teal) | System only, from payments |
| `PAID` | Plaćena | `status-success` | System (from payments) or the "mark as paid" dialog |
| `DECLINED` | Odbijena | `status-danger-muted` | Hand |
| `CANCELLED` | Stornirana | `status-neutral-strong` | Hand, with a reason |
Derived overlay **OVERDUE** ("Kasni N dana", `status-danger`): open status (ISSUED, SENT, PARTIALLY_PAID) and due_date < today. Shown as a red badge **next to** the stored status, never replacing it (today the red pill hides the real status).
PROFORMA has its own tiny set: `ISSUED`, `SENT`, `CONVERTED` (links to the invoice), `EXPIRED` (optional valid-until date). It never takes payments.

Allowed transitions (UI and server):
- DRAFT → ISSUED → SENT.
- ISSUED/SENT → DECLINED, CANCELLED (reason required).
- ISSUED/SENT/PARTIALLY_PAID → PAID (via the "mark as paid" dialog: date, amount (default: open), "Dodati u knjigu prihoda?" Da/Ne).
- PAID/PARTIALLY_PAID → back to open: **only by removing payments**. If any payment comes from a statement, the dropdown item is disabled with the tooltip "Plaćeno izvodom {n}: poništi uparivanje na izvodu". If payments are manual, a confirmation lists the effects ("Biće obrisane 1 uplata (1.200,00), 1 unos u knjizi prihoda; porez za Novembar će se preračunati").
- CANCELLED/DECLINED → ISSUED (reopen).
- Editing the lines of an invoice with payments is blocked. Issue a credit note instead (17.2.5a) or remove the payments.
- A manual payment can be corrected (pencil on the payment in the drawer, the same dialog as "Označi plaćeno" without the income book switch): new date and amount, never more than was open before it. The status and paid date follow the new total; the payment's live income book entry takes the new date and amount (a date in another year storno-es it and books a new one). Payments from a statement are corrected through the bank line.

## 17.1.3 List screen
- Header: title "Fakture", **period selector filtering by issue date with the default "Ove godine", but open invoices from earlier years are always included in the "Otvorene" and "Kasne" views** (fixes the current blind spot), primary button "Nova faktura", secondary "Učitaj fakturu" (slice 09).
- Money cards (BAM): Nenaplaćeno (with aging bar: in time / 1-30 / 30+), Kasni (count + oldest), Naplaćeno u periodu (+ average days to collect).
- View tabs with counts: Sve · Traži pažnju · Otvorene · Plaćene · Predračuni · Nacrti. Status chips filter (multi-select).
- Search: number, customer, amount (exact, e.g. "1200").
- Table columns: Broj · Kupac · **Status (dropdown)** · Izdata · Dospijeće (with "za 5 dana", "danas" or "kasni 12 dana") · Iznos (+≈BAM) · Plaćeno · actions menu (PDF, Pošalji, Dupliraj, Uredi, Storniraj).
- **Status dropdown in the row:**
  - The trigger **is the status pill**: coloured background or dot in the status colour, label, and a chevron. The current status's colour is visible without opening.
  - Items are pills in their own colours, with a check mark on the current one. Only allowed transitions are enabled. Disabled items show the reason on hover or long-press.
  - Selecting PAID opens the compact "mark as paid" popover in place (date, amount, add to book). Other changes apply immediately with an "Poništi" toast (10 s). Reasons (cancel/decline) use a small inline prompt.
  - Keyboard accessible. On mobile a bottom sheet with the same items.
- Bulk select: mark as sent, download PDFs (zip), export CSV/XLSX.
- Page size 25 (10/25/50). Filters, search, sort and page live **in the URL** (they survive opening and closing the drawer, unlike today).

## 17.1.4 Detail drawer (redesigned)
Width 640 px desktop, full-screen mobile. Fixed header + scrollable body + sticky footer actions.
1. **Header:** number · type, customer (link), status dropdown (the same component as the list), overdue badge.
2. **Amount block** in the figures typeface: total, paid, open; ≈ BAM for foreign currency; a progress bar paid/total.
3. **Timeline** (vertical): Kreirana (who) → Izdata → Poslata (email, to whom) → each payment (date, amount, source "Izvod 14, stavka 7" with a link to the line, or "Ručno") → Plaćena / Stornirana. Learned alias events ("ACME GMBH prepoznat kao Acme").
4. **Needs attention** (only if any): overdue, not sent, payment difference, missing customer data for the PDF.
5. **Lines** (a compact table) and notes.
6. **Income book:** entries created from this invoice (link).
7. **Sticky footer:** primary action by state: ISSUED → "Pošalji" (if email is enabled) or "Označi kao poslatu"; SENT/overdue → "Označi kao plaćenu"; PAID → "Preuzmi PDF". Secondary: PDF, Uredi, Dupliraj, more (Storniraj, Obriši (DRAFT only)).
- Prev/next arrows step through the current list (keyboard ← →).

## 17.1.5 Acceptance
- AC-17.1.1 In the list, a SENT invoice shows a violet pill-dropdown. Changing it to PAID from the row opens the popover. Confirming sets PAID, creates the payment and the income book entry, and the row updates without a reload.
- AC-17.1.2 An invoice paid from a statement: the dropdown shows "Izdata/Poslata" disabled with the tooltip naming the statement.
- AC-17.1.3 An invoice issued 2025-12-20, unpaid, appears under "Otvorene" in January 2026 with the default period.
- AC-17.1.4 An overdue SENT invoice shows the "Poslata" pill **and** a red "Kasni 12 dana" badge.
- AC-17.1.5 Opening and closing the drawer keeps the search "acme", page 2 and the sort.
