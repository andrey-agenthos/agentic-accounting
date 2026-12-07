# 21 · Design system rules: the figures typeface, formats, status colours

> Applies to every screen, PDF and email. As-is: numbers and dates use JetBrains Mono (`font-num`) in ~60 of ~78 files that show figures. Forms, PDFs and some dialogs use other fonts, and two different colour maps exist for invoice statuses. This slice fixes one system.

## 21.1 One typeface for all figures
- Token `--font-figures`. **A single distinct typeface used for every number, amount, currency code, percentage, date, time, invoice number, account number, JIB/JMBG and counter**, everywhere: tables, cards, inputs, chips, charts (axes and tooltips), drawers, PDFs (embedded), emails (with a web-safe fallback).
- Required properties: tabular (fixed-width) digits, clear 0/O and 1/l/I distinction, slashed or dotted zero not required, good Latin Extended coverage (č ć đ š ž) for mixed strings like "Izvod 14".
- **Typeface: "JetBrains Mono"** (weights 400/500/600), the same as the current app (decided, Q-DS-01), with `tabular-nums` and slight negative tracking. Fallback stack: `"JetBrains Mono", ui-monospace, monospace`. Body text stays Inter. The change from today is consistency: the current app skips it in ~20 places (forms, PDFs, dialogs).
- Implementation rules for the builder:
  - A `<Figure>` primitive (and `<Money>`, `<DateText>`, `<Percent>`, `<Code>` built on it) is the **only** way to render figures. A lint/test fails the build when a formatted amount or date is rendered outside these components.
  - Number inputs use the figures typeface and the BiH format with live formatting.
  - The PDF renderer embeds the same font file.
- Size scale for figures: 12 (table meta), 14 (table), 16 (input), 20 (card), 28 (drawer amount), 44 (hero). Weight 500; hero 600.

## 21.2 Formats (all languages)
| Thing | Format | Example |
|---|---|---|
| Amount | `#.##0,00` + space + currency label | `1.234,56 KM` |
| Currency label | BAM shown as "KM"; others ISO code | `120,00 EUR` |
| Negative | minus sign, colour by context | `−45,90 KM` |
| Percentage | 0 decimals in cards, 1 in tables | `33%`, `33,4%` |
| Date | `dd.MM.yyyy` | `07.12.2026` |
| Short date | `dd.MM.` | `07.12.` |
| Month | `{Mjesec} {yyyy}` | `Novembar 2026` |
| Date-time | `dd.MM.yyyy HH:mm` (24 h) | `07.12.2026 14:05` |
| Account no. | grouped `XXX-XXX-XXXXXXXX-XX` | `562-099-00000556-87` |
| JMBG | masked `••••••••••123` unless revealed | |
- In the money component the currency label is muted and 0.75× size.
- Inputs accept `1234,56`, `1.234,56`, `1234.56` and normalize them.
- The week starts on Monday.

## 21.3 Status colour system (one map, used everywhere)
Semantic tokens (light/dark variants defined by the designer, WCAG AA contrast for text on tint):
| Token | Meaning | Used by |
|---|---|---|
| `status-neutral` | draft/inactive | DRAFT, UPCOMING |
| `status-info` (blue) | issued/open | ISSUED, OPEN |
| `status-sent` (violet) | sent | SENT |
| `status-progress` (teal) | partial | PARTIALLY_PAID, PAID_PARTLY, PARTLY_ALLOCATED |
| `status-warning` (amber) | needs action soon | DUE_SOON, REVIEW, near limit |
| `status-danger` (red) | late/problem | OVERDUE, LATE, REVIEW_NO_SUGGESTION, over limit |
| `status-success` (green) | done | PAID, AUTO, CONFIRMED, MANUAL |
| `status-muted` (grey) | void | CANCELLED, DECLINED, SKIPPED, IGNORED |
- Every status display = coloured dot or pill **+ text label** (+ icon for danger and success), never colour only.
- **Status dropdowns** (invoices, obligations, fee charges) render the trigger as the pill of the current status (its colour visible when closed) and the items as pills in their own colours (17.1.3).
- Charts: income = green family, expenses = red family, limit line = amber, projection = dashed.

## 21.4 Acceptance
- AC-21.1 A visual regression test of the list, drawer, dashboard, PDF and email shows every figure in the figures typeface.
- AC-21.2 The same status has the same colour on every screen (a single token map in code; a unit test that imports one map).
- AC-21.3 English UI dates still read `07.12.2026`.
