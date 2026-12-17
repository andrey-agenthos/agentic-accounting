# 18 · Notifications (important)

> As-is: 3 reminder types, generated outside the app (n8n), in-app only, RS SP only, with one opt-out checkbox per type. Brevo handles lifecycle and billing emails. **New:** one notification engine inside the app, with a full catalogue, channels, recipients, preferences, digests, and no external generator.

## 18.1 Model
`notification`: `id, firm_id, sp_id (nullable), recipient_user_id or recipient_email (for SPs without login), type, severity (INFO, WARNING, CRITICAL), title, body (rendered from a template + params), action_url, due_date (optional), dedupe_key, status (UNREAD, READ, DONE, DISMISSED), channel (IN_APP, EMAIL), created_at, sent_at, expires_at`.
- **SP users (new):** an SP who has a login (01.5) is a recipient with `recipient_user_id` like a member. They get the notifications addressed to their SP in app and by email according to their own preferences (Q-T-03); SPs without a login keep receiving email only. Accountant digests are unchanged.
- `dedupe_key` (e.g. `contrib_due:{sp}:{2026-11}`) guarantees one notification per event per recipient.
- An obligation paid → its open reminders become DONE automatically.

## 18.2 Catalogue
Recipients: **A** = the SP's assigned accountant(s); **O** = firm OWNERs; **S** = the SP contact email (only where marked; emails to SPs are formal and templated).

| Type | Trigger | Default channel | To | Severity |
|---|---|---|---|---|
| `review_items_waiting` | Daily digest at 08:00 if any open items | in-app + email digest | A | INFO |
| `statement_parsed` | Statement parsing finished (with result counts) | in-app | uploader | INFO |
| `statement_failed` | Parsing failed / needs fixing | in-app + email | uploader | WARNING |
| `statement_missing` | No statement covering month M by day `notify.stmt_missing_day` (seed 5) of M+1 | in-app + digest | A | WARNING |
| `month_reopened` | Data changed in a closed month | in-app | A | WARNING |
| `obligations_ready` | Month M obligations computed for all the member's SPs (1st of M+1) | in-app + email | A | INFO |
| `obligations_email_not_sent` | By day `notify.email_run_reminder_day` (seed 5) the run for M has not been done | in-app + email | A, O | WARNING |
| `obligations_email_failed` | A send failed after retries | in-app + email | A | CRITICAL |
| `obligation_due_soon` | N days before the due date (config `notify.due_days_before` seed [5,2,0]), unpaid | in-app; email to **S** optional (firm setting, default on for [2]) | A, S | WARNING |
| `obligation_late` | Day after the due date, unpaid (then weekly) | in-app + email | A; S optional | CRITICAL |
| `obligation_changed_after_email` | An obligation changed after the email was sent | in-app | A | WARNING |
| `limit_threshold` | YTD crosses 80% / 90% of the limit | in-app + email | A, O; S optional | WARNING |
| `limit_projection_over` | The projection first goes over the limit | in-app | A | WARNING |
| `limit_exceeded` | YTD > limit | in-app + email | A, O, S | CRITICAL |
| `invoice_overdue` | An invoice becomes overdue | in-app (digest) | A | INFO |
| `invoice_paid` | An invoice is paid (auto) | in-app (digest) | A | INFO |
| `large_unknown_inflow` | An inflow > `notify.large_inflow` (seed 5,000 BAM) without a match | in-app + email | A | WARNING |
| `annual_1011_due` | 10, 20, 30 January: Obrazac 1011 | in-app + email | A; S optional | WARNING |
| `annual_return_due` | Before 31 March: annual return | in-app + email | A | WARNING |
| `salary_config_missing` | A new year without `rs.salary.avg_gross_monthly.<Y-1>` | in-app + email | platform admin, O | CRITICAL |
| `config_changed` | A config affecting obligations changed | in-app | O | INFO |
| `ocr_credits_low` / `ocr_credits_empty` | Balance < threshold / 0 | in-app + email | O | WARNING |
| `statement_quota_low` | Quota < 10% left | in-app | O | WARNING |
| `member_invited` / `member_joined` | Team events | email / in-app | invitee / O | INFO |
| `trial_ending` | 7, 2, 0 days before the trial ends | in-app + email | O | WARNING |
| `payment_failed` / `subscription_renewal` / `subscription_cancelled` | Billing events | email (+ in-app) | O | CRITICAL / INFO |
| `security_*` | New login from a new device, password changed, 2FA disabled | email | the user | WARNING |

Email import types (`email_held`, `email_unassigned`, `email_imported`, `email_no_credits`, `email_paused`, `email_settings_changed`) are listed in slice 25.10.

## 18.3 Preferences
- Per user: a matrix type × channel (in-app always on for CRITICAL; email toggleable) + digest time (default 08:00) + "samo moji preduzetnici" vs "svi" (OWNER).
- Per firm (OWNER): which types are sent to SPs, the SP email templates, and the reminder days.
- Per SP: opt-out of SP emails (e.g. the SP prefers a phone call). Obligation emails from slice 08 are not affected (they are a service, not a notification).

## 18.4 In-app center
Bell with an unread count. Tabs: Sve · Nepročitano. Actions: mark read, dismiss, open. Realtime updates. The full page "Obavještenja" has filters.

**The bell is news for firm members (decided 2026-12-17, built).** A notification of a type that describes an open state already shown as an item in "Čeka vas" is neither listed nor counted in the app for a firm member (OWNER, ACCOUNTANT, ...): `review_items_waiting`, `statement_missing`, `obligations_email_failed`, `obligation_due_soon`, `obligation_late`, `limit_exceeded`, `email_held`. The preferences dialog shows "u Čeka vas" instead of the in-app switch for them. Emails and the digest are unchanged, and an SP user (no "Čeka vas") still sees every type. Types whose open state has no source in "Čeka vas" yet (a change after the email, the 80/90 percent limit warnings, credits, quota, trial, payments) stay in the bell; each moves to the hidden list when its source is built.

Notifications are news ("what happened"); "Čeka vas" (business 6.3) is the work ("what is open"). A notification has no "done" of its own: anything that needs a person is an item in "Čeka vas", and the notification points there or to the place where it is fixed. `DONE` ("Riješeno") is set only automatically, when the cause is fixed. For a firm member, opening a notification about an entrepreneur never leaves the firm screens: the entrepreneur panel opens over the list, with the task that fixes it (business 6.7).

## 18.5 Email
One transactional email provider for everything: **Resend** (decided Q-NO-01; the current app uses Brevo + SMTP). All sending goes through one `EmailProvider` interface (send, send with attachments, webhook for delivered/bounced/complained), selected by config `email.provider`, so switching to Brevo, Postmark or SES means writing one adapter and changing config, with no change to templates or callers. Templates live in the app (not in the provider), in ba and en. Every email has an unsubscribe/preferences link, except security and billing emails.

## 18.6 Acceptance
- AC-18.1 On 2026-11-15 an SP with unpaid October contributions (due 20.11.) generates exactly one `obligation_due_soon` for the assignee (dedupe), and again on the 18th and 20th. Paying on the 16th marks the earlier one DONE and stops the rest.
- AC-18.2 The morning digest lists all SPs with open questions in one email.
- AC-18.3 Disabling the email for `invoice_paid` stops the emails, but the in-app notifications still appear.
