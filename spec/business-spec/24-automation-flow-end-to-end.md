# 24 · Automation flow end to end (read this before building)

> Ties slices 05-17 together. It describes one SP's month and the accountant's minute.

## 24.1 The month of one SP
```
Day 1-31  SP (via accountant, or later the SP itself) issues invoices  ──► invoice ISSUED (17)
          (optionally emailed to the customer → SENT)

Any day   Accountant uploads statement(s) (or bulk for all SPs)        ──► parsing queue (11)
          Provider parses → warnings fixed → balance check → preview (12.1.8) → "Potvrdi"
          Engine per line (12):
            IN  number+amount / alias+amount / rule  ──► AUTO: payment → invoice PAID → income book entry (13)
            OUT 712/713 + period + amount           ──► AUTO: obligation PAID + expense "Porezi i doprinosi" (15)
            OUT to firm account = fee               ──► AUTO: fee charge PAID (08)
            OUT known vendor (trusted rule)         ──► AUTO: expense with category (14)
            OUT own bank fee                        ──► AUTO: bank fee expense
            anything uncertain                      ──► review item with a one-click suggestion (12.5)
          Every human answer → rule/alias learned (12.4) → next month AUTO
          Every income change → income tax recalculated, limit re-evaluated (02, 15)

1st of M+1  Jobs: contributions + fee charges for M created; income tax for M created (if income>0);
            month-close checklist evaluated; notifications (18)

By ~5th    Accountant: overview (06) → answers remaining questions (Pitanja) → "Pošalji svima" (08)
           → each SP receives the email: amounts, slips PDF, 1002 PDF, 1007 PDF
           → accountant downloads XML 1002 (ZIP) for e-filing (10.4)

By 10th/20th SP pays tax (10th) / contributions + fee (20th)
           Next statement upload detects the payments → obligations PAID automatically
           Unpaid → due-soon / late notifications (18)
```

## 24.2 The accountant's minute per SP (steady state, month 3+)
1. Statement uploaded (bulk, 0 s per SP: the account number routes it).
2. Preview: "41 automatski · 1 za potvrdu" → Potvrdi (5 s).
3. One question: "Uplata 350,00 UPWORK → prihod (usluge)?" Enter (3 s, learned).
4. Month closes automatically when the obligations are computed.
5. "Pošalji svima" covers all SPs at once (1 click for the whole firm).
6. XML ZIP for all SPs (1 click).
Target ≤ 1 min per SP. The metric M-1 is measured per month close.

## 24.3 Manual paths that stay available
- Mark an invoice paid by hand (+ "dodati u knjigu prihoda?").
- Manual income book entry (cash).
- Manual expense (cash) with an optional OCR scan.
- Mark an obligation paid by hand.
- Each is reconciled later when the bank line arrives (claimed, never duplicated).

## 24.4 Failure modes and what the user sees
| Failure | Behaviour |
|---|---|
| Provider down or rate-limited | Upload queued; "U redu za obradu". Nothing lost. |
| AI down | Deterministic matching only; more review items; no error shown. |
| Missing FX rate | `RATE_MISSING` review item; nothing booked with a wrong amount. |
| Missing salary config for a new year | Contributions not generated; admin and OWNER alerted (CRITICAL); overview shows "Čeka konfiguraciju". |
| Email bounce | Overview "Email: neuspjelo", notification, retry with a corrected address. |
| Late statement for a closed month | Month reopens, obligations recalculated, "Promijenjeno nakon slanja" + offer of a corrected email. |
| Entrepreneur activated after the 1st, or a month opened that was never calculated | The working month is calculated on activation; any month can be calculated with "Preračunaj obaveze" (8.6). A month never shows 0,00 only because the job ran before the entrepreneur existed. |
