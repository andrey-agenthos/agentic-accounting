GOAL: Write a detailed business specification, sliced into small files (index + one file per slice, in a separate folder) so another AI can build a NEW app end to end from it. Extract everything from the current app. Before finalizing, ask me every question needed to be 100% sure, and warn me about anything I forgot.

PRODUCT: Accountant-first app for Republic of Srpska (RS) sole proprietors (SP). It targets accountants, not companies directly. Bank statements are the single source of truth, and everything automatable is automated (~99%), so an accountant spends ~1 min per SP instead of 30-60. MVP covers small SPs only. Leave a clearly marked placeholder for SPs over 100,000 BAM. Skip time tracking.

RS RULES (full detail, all in config, nothing hardcoded): small-SP limits (0-50k, 50-100k BAM/year), the 100k threshold (above it: PDV registration, no longer "small", 10% income tax instead of 2%, expenses deductible, 3-4 books instead of one income book), all taxes and contribution rates and limits, average RS salaries. Include the activity code (šifra djelatnosti) database with type-ahead search.

DASHBOARD: Welcome message with the small/not-small status. Current-month income, expenses and difference (big number). A limit-progress card (e.g. 33% of 100k). An "needs attention" card. Charts, unpaid invoices, year totals.

CLIENTS (the SP's own customers): table, stats, management, domestic and foreign, currencies. Keep the naming clearly separate from the accountant's clients (who are SPs).

INVOICES: List, PDF, templates. Support both creating invoices and uploading existing ones (scanned/OCR via WorksOS, which spends WorksOS credits: spec credit usage, user-visible cost, limits, confirmation before scanning, and manual-entry fallback). Improvements: change status directly from the list, status dropdown shows the current status colour, better detail drawer. One distinct typeface for all numbers, currencies and dates, used consistently everywhere.

EXPENSES: Better category management. Write a very detailed spec of how AI plus a deterministic system match bank transactions to expenses and to invoices. Matching is internal and replaces the current approach. WorksOS/Vorxos only parses statements.

BANK STATEMENTS: Keep as is. They are the primary source.

AUTOMATION FLOW: The user issues an invoice, and the system does the rest. Statement transactions are auto-matched to invoices and expenses. Invoices are marked paid. The income book is populated from the statements (manual entry and "mark as paid, add to book?" stay available). When confidence is below 100%, the system asks. The accountant or user resolves it manually and the system learns for the future.

TAXES AND CONTRIBUTIONS: Keep current formulas. Detect from statements whether a tax or contribution was paid.

CALCULATORS: Keep as is. Drop benefits, news, functions, help and guides for now.

SETTINGS: Business data, bank accounts, personal info, security, subscription, language, team, notifications (important), data download, account deletion. Keep all.

ACCOUNTANT MODULE:
- Registration and easy onboarding of client SPs. The accountant enters the SP's data and acts on the SP's behalf, with no real impersonation and no SP self-registration for now.
- Monthly overview table per client: total income, expenses, invoices issued/paid, taxes and contributions due, and the accountant's service fee (entered at onboarding).
- One button emails all SPs what they owe: taxes, contributions and the service fee. The email contains everything needed to pay: payment slips (municipality, accounts, purposes, amounts) and forms 1002/1007 attached.
- Per-client XML download for contributions.
- Over-100k SPs come later.

OUTPUT: Business spec only (rules, flows, data, edge cases, acceptance criteria, config keys), sliced and ordered, with an open-questions file.
