# 04 · Business data model (entities and relations)

> Logical model, not SQL. Each entity lists its key business fields. Details live in the referenced slices. Every SP-owned entity carries `firm_id`, `sp_id`, `created_at`, `created_by`, `updated_at`, and `deleted_at` (soft delete where noted). Money: decimal(14,2) + currency (ISO). Dates: date without time. Timestamps: UTC, displayed in Europe/Sarajevo.

```
platform_admin
config_value (key, jurisdiction, value, valid_from, valid_to)            [02]
activity_code (code, level, names, keywords)                             [03]
municipality (code, name, entity)                                        [02.7]
treasury_account (bank, account) → config                                [02.6]
fx_rate (date, currency, middle)                                         [02.8]
merchant (name_key, display, default_category)                           [12.4.4]

firm ──< firm_member (user, role OWNER|ACCOUNTANT, status)                [05]
firm ──< firm_bank_account (kind DOMESTIC/FOREIGN)                       [19.2]
firm ──< expense_category (firm list; system categories global)          [14]
firm ──< credit_ledger                                                   [09]
firm ── subscription (plan, status, period)                              [19.4]
firm ──< sp                                                              [05]
   sp ── sp_owner (person data, JMBG enc., contact emails)
   sp ──< sp_bank_account (kind DOMESTIC/FOREIGN)                        [11.7]
   sp ──< sp_assignment (member)                                         [01.4]
   sp ──< sp_activity_history (type, valid_from)                         [02.3]
   sp ──< sp_fee_schedule (amount, from, to)                             [08]
   sp ── sp_settings (invoicing, automation, notifications)              [19.3]
   sp ──< customer ──< customer_alias (ACCOUNT|NAME_KEY, shared)          [16, 12.4]
   sp ──< invoice ──< invoice_line                                       [17]
          invoice ──< invoice_payment (MANUAL|STATEMENT, line_id)         [12.2]
   sp ──< supplier ──< supplier_document (OCR)                           [09]
   sp ──< bank_statement (version) ──< statement_line                    [11]
          statement_line ── resolution (class, band, evidence, effects)  [12.1]
          statement_line ──< review_item                                 [12.5]
   sp ──< match_rule (SP scope)  /  firm ──< match_rule (FIRM scope)     [12.4]
   sp ──< expense (class, category, links)                               [14]
   sp ──< income_book_entry (year, number, columns, links)               [13]
   sp ──< obligation (CONTRIBUTIONS|INCOME_TAX|SERVICE_FEE, period)       [15, 08]
          obligation ──< obligation_payment (line or manual)
   sp ──< month_close (year, month, checklist, closed_at)                [12.5.3]
   sp ──< generated_document (slip, 1002, 1007, xml; hash, version)      [10]
   sp ──< obligation_email (month, status, attachments)                  [08]
notification, notification_preference                                    [18]
audit_event                                                              [23.3]
provider_upload_log (job, document, sp)                                  [11.1]
ai_call_log (firm, sp, tokens, cost)                                     [12.4.6]
```

## Key invariants
- I-1 A statement line has at most one active resolution. All effects reference the line and are reversed together.
- I-2 `Σ invoice_payment.amount` drives invoice status (17.1.2). Nothing else sets PAID/PARTIALLY_PAID.
- I-3 Income book entries are numbered gap-free by creation per SP per year (storno keeps the number).
- I-4 An obligation with any payment is frozen (its amount no longer recalculates). Differences are shown, not overwritten.
- I-5 No business entity is hard-deleted while it has dependent booked data (archive instead).
- I-6 A customer, category or rule referenced by the AI or a rule is always validated to exist and belong to the same SP/firm.
- I-7 `firm_id` of every child equals the SP's `firm_id` (tenant isolation, tested).
