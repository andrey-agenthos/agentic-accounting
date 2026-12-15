# 05 · Firm registration, team, and onboarding an SP

> Depends on: 01, 02, 03. Feeds: everything else.

## 5.1 Owner registration and firm onboarding (self-service, the only public sign-up)
> **Changed by slice 27 (decided 2026-12-15):** while `registration.mode = request` (the default) this sign-up is reachable only through a personal sign-up link issued after the operator approves an access request. Everything below is unchanged once the person is on the form. With `registration.mode = open` this section applies as written.

Registration is split in two so the first screen stays short: **create the account** (5.1.1), **verify the email** (5.1.2), and only then **set up the firm** in a wizard (5.1.3). Nothing about the firm is asked before the email is verified. Decided 2026-12-07.

### 5.1.1 Sign-up (account only)
- Fields: **first name, last name, email, username, password.** Nothing else. Password min `auth.password_min` = 10 with a strength meter. Username: 3 to 30 characters, lower-case letters, digits, `.` and `_`, unique across the platform; shown as a hint, checked as the user types.
- One required checkbox under the button: acceptance of the terms and privacy notice. It is a legal consent, not a field; the date and version accepted are stored on the user.
- **"Sign up with Google"** is the alternative to the form (it needs the terms checkbox ticked first). Google supplies first name, last name and a verified email; the username is generated from the email (editable later in settings) and no password is set (the user can add one in settings).
- A captcha (Cloudflare Turnstile, decided Q-AU-01) protects sign-up and code resend. The previous reCAPTCHA/hCaptcha text is retired.
- Marketing consent, phone, firm name, JIB, city and everything else move to the wizard (5.1.3) or to settings.
- Sign-in accepts **email or username** plus the password (or Google).

### 5.1.2 Email verification: a 6-digit code, not a link
- After the form is submitted the account exists but is **unverified** and has no session. The email contains a **6-digit code** and the screen asks for it ("Unesite kod koji smo poslali na ...").
- The code is valid 10 minutes, allows 5 wrong attempts (then a new code is needed), can be resent after 60 seconds (max 5 sends per hour), and only the newest code works. A correct code verifies the email, signs the user in and opens the wizard.
- The user can change the email on that screen if they mistyped it.
- Google sign-up skips this step: the provider has already verified the address.
- An unverified account that is never completed is deleted after 24 hours, and the email and username become free again.
- Invitation links (5.2, 5.2a) stay links; an invited user's email is verified by the act of opening the invitation sent to it.

### 5.1.3 Firm wizard (shown right after the first verified sign-in, and again until finished)
A verified user who has no firm and no pending invitation always lands on the wizard; closing the browser resumes at the last step (`?step=N`, progress autosaved).
1. **Firm:** name, address (optional), municipality, phone, email for SPs (the reply-to of obligation emails, prefilled with the account email), logo (optional), marketing consent (optional). The firm's JIB is not asked here (the owner rarely has it at hand when signing up); it is added later in the firm settings. **Saving this step creates the firm and the OWNER membership, and starts the trial.**
2. **Fees:** fee-receiving bank account(s), domestic or foreign (11.7) (used for service-fee slips and fee detection, 12.3.5) and an optional default monthly service fee in BAM, which prefills new SPs.
3. **Team:** invite members (optional, skippable).
4. **First SP:** add one (5.3) or import several (5.4), skippable. Finishing lands on the overview.
- The trial starts when the firm is created in step 1, not when the account is created (slice 19).
- If the email already has a pending invitation, the wizard first offers "Prihvati pozivnicu" for it; a person can accept an invitation to someone else's firm and later also create their own.
- When the firm's JIB is entered in the firm settings, a JIB already used by another firm is warned about without revealing which firm (as in 5.3).

## 5.2 Team
- Invite by email: role OWNER or ACCOUNTANT. The invite link is valid `auth.invite_days` = 14 days and can be resent or revoked.
- Accept: create an account (or log in) → membership ACTIVE.
- Member list: name, email, role, status (INVITED/ACTIVE/DISABLED), assigned SPs count, last activity.
- OWNER actions: change role, disable, re-enable, remove (only if never active), assign or unassign SPs (bulk).
- Seats are unlimited (pricing is per active SP, 19.4).
- 2FA (TOTP) is optional per member. The OWNER can require it for the whole firm (setting).

## 5.2a Inviting an SP user (new, decided 2026-12-07)
- Who: an OWNER or an ACCOUNTANT assigned to the SP. Where: the SP's page ("Pozovi preduzetnika") and as an optional last step of the onboarding wizard (5.3). Never available to the SP themselves, and there is no public SP sign-up.
- Input: the SP owner's email (prefilled from the SP's contact email). One active SP user per SP in the MVP.
- Flow: invite email (single-use link, valid `auth.invite_days` = 14 days, names the firm and the inviting accountant) → the SP sets a password (same rules as 5.1) and, if the firm requires 2FA, enrols TOTP → status `ACTIVE`, and the SP lands on their own dashboard.
- States: `INVITED`, `ACTIVE`, `DISABLED`. The inviter can resend, revoke or disable; disabling ends all sessions. The SP list shows the state ("Pozvan", "Aktivan", "Nije pozvan").
- Permissions: see 01.4. The SP user sees only their SP. Read-only for them: SP data, bank accounts, activity type, service fee, firm items.
- Notifications to the SP follow slice 18 (everything addressed to the SP, in app and email).
- Billing: SP users are not seats and do not change the price (19.4).

## 5.3 Onboarding one SP (accountant enters everything; target < 3 minutes)
A wizard with autosave (draft SPs are listed as "U pripremi"):

**Step 1: Osnovno**
- Business name (as registered), JIB (13 digits, checksum validated, unique within the firm and warned across the platform without revealing details), activity code (type-ahead, slice 03, required), activity type (PRIMARY / SUPPLEMENTARY / ADDITIONAL, required), registration date (required; the date in the registration certificate), municipality (required, from the list), business address (street, city, postal code), PDV status (must be "Nije u PDV sistemu"; if "U PDV-u" → blocked with "Preduzetnici u PDV sistemu nisu podržani u ovoj verziji", slice 22). **Changed by 26.9 (proposal):** the category (Mali preduzetnik / Vodi poslovne knjige) replaces the small-entrepreneur checkbox, and "U PDV sistemu" (+ PDV number and date) is allowed for "Vodi poslovne knjige".
- Small-entrepreneur confirmation: "Preduzetnik je u statusu malog preduzetnika (paušalno oporezivanje)" (required checkbox; others are blocked).

**Step 2: Vlasnik (owner)**
- First and last name, JMBG (13 digits, checksum; masked after save), contact email (**required**: obligation emails go here), phone, home address (optional).
- An optional second recipient email (e.g. a spouse or assistant).

**Step 3: Bankovni računi**
- At least one domestic business account: bank (from a list of RS/BiH banks), account number (16 digits, checksum validated), currency BAM, default yes/no. Optional foreign-currency accounts with IBAN, SWIFT/BIC and an optional intermediary bank (11.7).
- The treasury bank for slips is preselected by bank match (02.6.1) and changeable.

**Step 4: Usluga biroa (service fee)**
- Monthly fee amount (prefilled from the firm default), currency BAM, start month (default: the current month), "Uključi naknadu u mjesečni email" (default yes).
- Assigned accountant (default: the creator).

**Step 5: Početno stanje (opening state for this year)**
Because the SP may have been operating before onboarding:
- "Od kojeg mjeseca vodimo knjige u aplikaciji?" (default: January of this year, or the registration month if later).
- For earlier months of this year (if the accountant starts later): enter the collected income per month (needed for the YTD tax and the limit). Optional: obligations already paid per month (contributions and tax: paid yes/no + amount).
- Or upload statements from January (recommended; the engine reconstructs everything).
- Expected annual income band (planning, optional).

**Finish:** a summary with any missing data → "Završi". The SP becomes ACTIVE. The obligations for past months of the current year are generated (marked paid where indicated). The SP appears in the overview.

Validation summary: JIB, JMBG, account number checksums; registration date ≤ today; start month ≥ registration month; contact email format.

## 5.4 Bulk import of SPs (CSV/XLSX)
A template file with the columns of steps 1-4. Upload → row validation preview (errors per cell) → import valid rows as drafts or ACTIVE (if complete). In the MVP (decided Q-ON-01).

## 5.5 SP lifecycle
| State | Meaning |
|---|---|
| `DRAFT` | Onboarding not finished. Not billed, not in emails. |
| `ACTIVE` | Normal. |
| `PAUSED` | Activity temporarily suspended (mirovanje). From/to dates; no contributions for the paused days, partial months prorated (2.3a, decided Q-RS-09). |
| `CLOSED` | Business closed (odjava) on a date; the last month is prorated; read-only afterwards. |
| `ENDED` | The firm stopped serving the SP (data kept read-only for `retention.years` = 10; export available). |
Changing the activity type, municipality or address: a dated change (valid from), with history kept.

## 5.6 Acceptance
- AC-5.1 A complete SP can be onboarded with the keyboard only in under 3 minutes (usability test with 3 accountants).
- AC-5.2 An SP registered 2026-03-15 and onboarded on 2026-12-07, with monthly income entered for Mar-Nov, shows the correct YTD tax obligations for each month and contributions from March (prorated).
- AC-5.3 Entering a JIB that already exists in the firm shows "Preduzetnik s ovim JIB-om već postoji" with a link.
- AC-5.4 Choosing "U PDV sistemu" stops the wizard with the over-100k placeholder message. **Replaced by 26.9 once 26 is accepted:** only "Mali preduzetnik" + "U PDV sistemu" is refused (`sp_form.err_pdv_small`).
- AC-5.5 An accountant invites an SP by email. The SP accepts, sets a password and sees only their own SP's workspace. Another SP's URL returns "not found".
- AC-5.6 An SP user cannot invite anyone, cannot open firm settings, billing or team, and cannot edit the service fee or bank accounts.
- AC-5.7 Disabling the SP user ends their open sessions within a minute, and their earlier entries remain in the audit log with their name.
