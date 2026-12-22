# 16 · Customers (Kupci): the SP's own customers

> Naming: "Kupci" in the UI, `customer` in code. Never "klijenti" (slice 01). The accountant's SPs are "Preduzetnici".

## 16.1 Fields
| Field | Required | Rule |
|---|---|---|
| `name` | yes | |
| `country` (ISO-2) | yes | Searchable list by country name; default Bosna i Hercegovina. |
| `type` | yes | `DOMESTIC_COMPANY` (pravno lice / SP u BiH), `DOMESTIC_PERSON` (fizičko lice), `FOREIGN`. Country ≠ BA forces FOREIGN. Every type can be picked at any time, on create and on edit: a domestic type sets the country to BA, "Strani" clears BA so a country has to be picked. Switching between domestic and foreign resets the currency, document language and number format to that type's defaults. |
| `tax_id` | DOMESTIC_COMPANY: required, decided Q-CU-01 (13 digits + checksum) | JIB 13 digits for BiH (with format validation); free text for foreign companies (VAT ID). |
| `pdv_number` | no | 12 digits, if the customer is in PDV. |
| `email`, `phone` | no | Email validated. |
| `address`, `city`, `postal_code` | DOMESTIC_COMPANY and FOREIGN: address + city required | Printed on invoices. |
| `default_currency` | no | Prefills the invoice currency. |
| `document_language` | no | `ba` or `en`; prefills the invoice language. Default: `ba` for DOMESTIC_*, `en` for FOREIGN. |
| `number_format` | no | Number and date format on this customer's documents: `BA` (`1.234,56`, `07.12.2026`) or `EN` (`1,234.56`, `07/12/2026`). Default: follows `document_language` (EN for en, BA for ba). Editable per customer (decided Q-DS-02). |
| `payment_terms_days` | no | Default due date offset (fallback: the SP setting, seed 15; the current app uses 7). |
| `default_income_column` | no | services / goods / products / other (for the income book). |
| `bank_aliases` | system | Learned payer names and accounts (slice 12.4), shown read-only with delete. |
| `notes`, `archived` | | |

The current app's unused columns (company, region, zip) are not carried over, except postal code.

## 16.2 List screen
- Cards: "Nenaplaćeno" (all-time open receivables in BAM, how many customers owe, oldest days late), "Prihod {year}" (collected this year from the income book by customer + the top customer's share), "Struktura" (domestic vs foreign by revenue).
- Tabs: Svi / Duguju / Domaći / Strani / Nepotpuni (missing required data for their type) / Arhivirani.
- Table: name + missing-data chips, type, city and country, revenue this year (with a share bar), open amount, currency, last activity. Sortable by every column. Default sort: open amount desc. Search: name, tax id, email, city. Page size 25 (selectable).
- Drawer: details, actions (Uredi, Nova faktura, Arhiviraj), invoices list with statuses, payments received (from the income book), bank aliases, stats (average days to pay, on-time %).

## 16.3 Rules
- R-16.1 A customer with invoices cannot be deleted, only archived. A customer without invoices can be deleted.
- R-16.2 Duplicate prevention: the same `tax_id`, or the same normalized name + country, warns "Kupac već postoji" with a link.
- R-16.3 Customers can be created from the invoice form (inline), from a statement line ("Nova faktura iz uplate", prefilled with the payer name and account), and from OCR of an uploaded invoice (slice 09).
- R-16.4 Foreign customers: the currency defaults to EUR. Invoices print the international payment instruction (IBAN/SWIFT).

## 16.4 Acceptance
- AC-16.1 Creating "Acme GmbH" (DE) sets the type FOREIGN automatically and the currency EUR.
- AC-16.2 A customer with 3 invoices shows "Arhiviraj", not "Obriši".
- AC-16.3 Revenue this year equals the sum of the income book entries linked to that customer this year.
