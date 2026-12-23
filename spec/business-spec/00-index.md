# Business specification: accountant-first bookkeeping for RS small sole proprietors

**Status:** v1.0 (2026-12-07). Every product question is answered (see [90](90-open-questions.md)). The remaining items are build-time dependencies: an accountant signs off the RS config and reference data, the builder fetches the official form layouts, and the QR format is confirmed with the banks.
**Audience:** an AI or team building a **new** app end to end. This is a business spec: rules, flows, data, edge cases, acceptance criteria, config keys. The technical choices live in the companion [tech spec](../tech-spec/00-index.md); where the two meet, this spec states the rule and the tech spec the mechanism.
**Source:** extracted from the current app (code, live staging config, design docs) plus the product goal ([../GOAL.md](../GOAL.md)). Where the new behaviour differs from the current app, the slice says "As-is … New …".

## How to read
1. Start with **01** (product, roles, naming), then **24** (the end-to-end flow), then build in the order below.
2. Every legal number is config (slice **02**). Never hardcode.
3. Each slice ends with acceptance criteria (AC-…). They are the definition of done.
4. Questions are tagged `Q-…` and listed in **90**. Build with the stated default until answered.

## Build order (slices)
| # | Slice | Depends on |
|---|---|---|
| 01 | [Product, scope, roles, naming](01-product-scope-and-roles.md) | |
| 02 | [RS rules and configuration catalogue](02-rs-rules-and-config.md) | 01 |
| 03 | [Activity codes with type-ahead](03-activity-codes.md) | 02 |
| 04 | [Business data model](04-data-model.md) | 01-03 |
| 05 | [Firm registration, team, SP onboarding](05-firm-registration-team-and-sp-onboarding.md) | 02-04 |
| 16 | [Customers (Kupci)](16-customers.md) | 04 |
| 17.1 | [Invoices: model, statuses, list, drawer](17-invoices-1-model-list-drawer.md) | 16, 21 |
| 17.2 | [Invoices: create, numbering, PDF, templates, sending](17-invoices-2-create-pdf-templates.md) | 17.1 |
| 21 | [Design system: figures typeface, formats, status colours](21-design-system-figures-and-status.md) | (cross-cutting, start early) |
| 11 | [Bank statements](11-bank-statements.md) | 04, 05 |
| 12.1 | [Matching: pipeline and confidence](12-matching-1-pipeline.md) | 11 |
| 12.2 | [Matching: inflows](12-matching-2-inflows.md) | 12.1, 17 |
| 12.3 | [Matching: outflows](12-matching-3-outflows.md) | 12.1, 15 |
| 12.4 | [Matching: learning and AI](12-matching-4-learning-and-ai.md) | 12.1 |
| 12.5 | [Matching: review queue, month close, test catalogue](12-matching-5-review-queue.md) | 12.1-12.4 |
| 13 | [Income book](13-income-book.md) | 12 |
| 14 | [Expenses and categories](14-expenses-and-categories.md) | 12 |
| 15 | [Taxes and contributions](15-taxes-and-contributions.md) | 02, 13 |
| 09 | [Document upload, OCR, credits](09-document-upload-ocr-credits.md) | 11.1, 14, 17 |
| 10 | [Forms 1002/1007, XML, slips](10-forms-1002-1007-and-xml.md) | 15 |
| 08 | [Obligations email run and service fee](08-obligations-email-run-and-service-fee.md) | 10, 15 |
| 06 | [Accountant workspace and monthly overview](06-accountant-workspace-and-monthly-overview.md) | 08, 12, 15 |
| 07 | [SP dashboard](07-sp-dashboard.md) | 13-17 |
| 18 | [Notifications](18-notifications.md) | all |
| 19 | [Settings, subscription, export, deletion](19-settings-billing-export-deletion.md) | all |
| 20 | [Calculators](20-calculators.md) | 02 |
| 22 | [⚠ Placeholder: SPs over 100,000 BAM](22-over-100k-placeholder.md) | 02 |
| 23 | [Non-functional: security, audit, performance, migration](23-non-functional-security-audit.md) | all |
| 24 | [Automation flow end to end](24-automation-flow-end-to-end.md) | overview |
| 25 | [Importing statements and invoices by email](25-email-import.md) | 05, 09, 11, 17, 18 |
| 26 | [Bigger SPs: categories, business books, PDV, income book V2](26-bigger-sps-books-and-pdv.md) (proposal) | 02, 05, 13, 14, 15, 17, 08, 06 |
| 27 | [Access requests (gated registration)](27-access-requests-gated-registration.md) | 05, 23 |
| 28 | [Statuses, badges and action items: one language](28-statuses-badges-and-action-items.md) (approved 2026-12-17, not built) | 06, 21, 08, 15 |
| 29 | [Fee collection ("Naplata"): who paid the firm, who owes, expected inflow](29-fee-collection.md) (built 2026-12-18) | 08, 12.3.5, 11, 28 |
| 30 | ["Otvoreno": whose move it is, and a statement on its way](30-open-work-and-waiting-for-statement.md) (built 2026-12-23, not merged) | 28, 06, 25, 18 |
| 90 | [Open questions](90-open-questions.md) | |
| 91 | [Warnings, gaps, and current-app traps](91-warnings-gaps-and-forgotten-items.md) | |

## Out of scope (MVP)
Time tracking, benefits, news/content, feature voting, help/guides, Google Calendar, reading a user's own Gmail/Outlook mailbox (documents arrive by forwarding to the firm address instead, slice 25), per-SP email addresses, freelancers and FBiH/BD, SP self-registration (SP login by accountant invitation **is** in the MVP, see 01.4-01.5 and 05.2a), over-100k processing (placeholder only), credit notes, e-banking batch export.

## Conventions
- IDs: rules `R-x.y`, acceptance `AC-x.y`, questions `Q-AREA-n`, config keys `dotted.names`.
- Language: UI copy examples in Bosnian (ba). The English UI uses the same formats for numbers and dates.
- "SP" = samostalni preduzetnik; "firm" = the accountant's biro; "customer/kupac" = the SP's customer.
