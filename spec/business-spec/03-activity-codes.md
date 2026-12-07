# 03 · Activity codes (šifre djelatnosti) with type-ahead search

> Depends on: 02. Used by: 05 (SP onboarding), 19 (settings), 10 (forms).
> As-is: the current app stores the code as free text (`profiles.business_activity_code`), with no list, search or validation. This slice replaces that.

## 3.1 Data
Table `activity_code`, read-only reference data seeded by the platform:

| Field | Type | Example |
|---|---|---|
| `code` | string, the official format with a dot | `62.01` |
| `level` | enum `SECTION`, `DIVISION`, `GROUP`, `CLASS` | `CLASS` |
| `section` | letter | `J` |
| `parent_code` | string | `62.0` |
| `name_lat` | string, Latin script | `Računarsko programiranje` |
| `name_cyr` | string, Cyrillic script | `Рачунарско програмирање` |
| `name_en` | string, optional | `Computer programming activities` |
| `keywords` | list of strings, curated synonyms | `["programiranje","softver","IT","developer","aplikacije"]` |
| `small_sp_allowed` | boolean, default `true` | Reserved. No restriction in the MVP (decided Q-AC-02); all codes are allowed. |
| `valid_from` / `valid_to` | dates | Classification version |

Source: the official RS activity classification (Klasifikacija djelatnosti Republike Srpske, aligned with NACE Rev. 2). Only `CLASS` rows (4-digit, `NN.NN`) can be selected. Sections, divisions and groups are shown as context. **Source (decided Q-AC-01):** export the current app's activity-code table, clean it (duplicates, missing parents, Latin spelling), and have an accountant review it before seeding. The builder seeds it from a CSV with exactly the columns above.

## 3.2 Type-ahead search behaviour
- One input "Šifra djelatnosti". The user types a code fragment (`62`, `62.0`, `6201`) or words (`programiranje`, `frizer`).
- Normalization: lower case, diacritics folded (č/ć→c, š→s, ž→z, đ→dj and d), Cyrillic transliterated to Latin, dots and spaces removed for code matching.
- Ranking: (1) exact code, (2) code prefix, (3) name starts with the query, (4) all query words in name or keywords, (5) partial word match. Ties are ordered by code.
- Results show `code · name` plus the section name in muted text. At most 10 results. The first result is highlighted. The list is keyboard-navigable (↑ ↓ Enter Esc).
- Response time under 100 ms for the full list (the list is small enough for an in-memory or client-side index).
- The stored value is the `code`. The display always resolves the current name.
- Free text is not accepted. If nothing matches, the empty state reads "Nema rezultata. Provjerite šifru u rješenju o registraciji."

## 3.3 Where it is used
- SP onboarding (05) and SP business data (19): required, one primary code.
- Display on the SP header, the invoice PDF issuer block (optional, setting), and accountant overview filters (06: filter by section).
- An SP may have additional registered codes (secondary), stored as a list with the same picker. They are informational in the MVP.

## 3.4 Acceptance
- AC-3.1 Typing `programir` shows `62.01 Računarsko programiranje` among the top three.
- AC-3.2 Typing `6201` or `62.01` shows `62.01` first.
- AC-3.3 Typing `рачунар` (Cyrillic) finds the same class.
- AC-3.4 A value that is not in `activity_code` cannot be saved. Existing data migrated from the old free text that does not match is flagged "Neispravna šifra" in the accountant overview until fixed.
