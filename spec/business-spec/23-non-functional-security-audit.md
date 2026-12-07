# 23 · Non-functional requirements: security, privacy, audit, performance, i18n, migration

## 23.1 Security and access
- Every read and write is authorized server-side by firm membership + SP assignment, or for an SP user by their own SP (01.4). No client-side-only checks. Tenant isolation is also enforced in the database (per firm, and per SP for SP users), so a missed check in code cannot leak data between firms (tech spec 03 §3.4).
- Personal data: JMBG and private addresses are encrypted at rest (column-level) and masked in the UI. Reveal is logged.
- 2FA (TOTP) is available to all members and can be required by the firm. Sessions expire after `auth.session_idle_hours` = 12 of inactivity.
- Rate limits on auth endpoints. Captcha on sign-up, login after 3 failures, reset and resend.
- Secrets (provider keys, Stripe, email) only server-side. The provider's signed URLs expire in ≤ 1 h.
- File uploads: type sniffing (not only extension), max sizes, no virus scan in the MVP (decided Q-NF-01), but every upload passes through one `UploadScanner` hook (default: no-op that returns CLEAN) before processing, so a scanner (e.g. ClamAV) can be added later without touching the upload flows; files keep a `scan_status` field from day one, stored per firm/SP path, private.

## 23.2 Privacy and legal (Bosnia and Herzegovina, RS)
- The firm is the controller of SP data. The platform is the processor. A data processing agreement is accepted at firm sign-up (decided Q-LE-01).
- The AI provider receives only the minimal fields (12.4.6). No training on customer data (provider setting).
- Retention: books and source documents are kept `retention.years` = 10 (decided Q-LE-01).

## 23.3 Audit log
Every create, update and delete on business data and every automatic decision: `at, firm, sp, actor (member or system), action, entity, entity_id, before, after (diff), source (ui, api, automation, import), request_id`. Immutable (append-only). Viewable per SP and per firm (06.5).

## 23.4 Performance targets
| Operation | Target |
|---|---|
| Page loads (p95) | < 1.5 s |
| Monthly overview, 100 SPs | < 2 s |
| Matching a 200-line statement (without AI) | < 5 s; with AI < 30 s (async, progress shown) |
| Obligations email run, 100 SPs | < 5 min |
| Activity code search | < 100 ms |
Scale target for the MVP: 50 firms, 2,000 SPs, 1M statement lines/year.

## 23.5 Reliability
- Background jobs (parsing queue, matching, monthly obligation generation, email runs, notifications, FX import) are idempotent, retried with backoff, and monitored (failed-job alert to the platform admin).
- The daily FX import runs at 08:00 and 12:00 (CBBH publishes daily). A missing rate raises review items, not wrong numbers.
- Daily backups, point-in-time recovery 7 days.

## 23.6 Internationalization
- All UI text in translation files (ba, en). No hardcoded strings. System category names are translated. Firm categories have ba + en names.
- Bosnian plural forms (1 / 2-4 / 5+) through a helper. i18next `_few` does not work for `ba`, as found in the current app.
- **Locale code (clarified 2026-12-07):** the UI key stays `ba`, but the BCP 47 tag used for number, date and plural rules is **`bs-Latn-BA`** (Bosnian, Latin). `ba` in BCP 47 is Bashkir and must never be passed to `Intl`. Messages use ICU MessageFormat plurals, which handle 1 / 2-4 / 5+ correctly.
- Legal texts on forms and slips follow the official forms (not translated).

## 23.7 Accessibility
WCAG 2.1 AA: keyboard operability (critical for the review queue), focus states, contrast, labels, status never by colour only.

## 23.8 Migration from the current app (decided Q-MI-01: start empty)
The new app **starts empty**. No users, SPs or bookings are imported. Firms register fresh and onboard their SPs with the wizard and bulk import (slice 05).
- Opening state per SP (05, step 5) covers the mid-year start: YTD income before the start date, last invoice number per series, tax and contribution obligations already paid this year. This is what keeps the limit and income tax correct without history.
- Old data stays in the current app. Users export it there (PDF/CSV) if they need it.
- Builder: no migration code and no compatibility with the current schema.

## 23.9 Environments
Separate staging and production, with separate provider keys. Config (slice 02) is exportable and importable between environments. Feature flags per firm for gradual rollout of AI and auto-apply.
