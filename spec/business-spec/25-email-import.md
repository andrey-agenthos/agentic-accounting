# 25 · Importing statements and invoices by email

> Depends on: 05 (SP bank accounts and JIB), 09 (scanning and credits), 11 (statements), 17 (invoices), 14 (supplier bills), 18 (notifications).
> **New (decided 2026-12-07):** email is the **preferred** way documents reach the app. Each firm gets one private email address. SPs, banks and the accountant send or forward statements and invoices to it. The app checks the sender, works out which SP each document belongs to, parses it and puts it in front of the accountant. Upload (09, 11.2) stays available and behaves the same.
> **Where it runs:** receiving, sender checks, virus scan, parsing and the first SP assignment run in **VorxOS** (its email intake R22 and clients R21). The app owns the firms, SPs, senders, screens and bookkeeping. This slice states the rules. Tech spec [12](../tech-spec/12-email-import-via-vorxos.md) gives the mechanism and the VorxOS changes it needs.

## 25.1 Terms
| Term | Meaning |
|---|---|
| **Firm address** | The firm's private email address, e.g. `lescesen@colosius.com`. One per firm. |
| **Verified sender** (Provjeren pošiljalac) | An email address or company domain the firm trusts. Its mail is imported automatically. |
| **Unverified sender** (Neprovjeren pošiljalac) | Any other sender. Its mail is held for an OWNER or ACCOUNTANT to approve or decline. |
| **Email inbox** (Pristigla pošta) | The firm-level list of everything that arrived, held, imported or was declined. |
| **Unassigned** (Nedodijeljeno) | A parsed document the system could not attribute to an SP. It waits for manual assignment. |

## 25.2 The firm address
- R-25.2.1 Created automatically when the firm registers (05). Shown in Firm settings → "Email uvoz" with a Copy button, and in every SP's workspace ("Pošaljite izvode i fakture na …").
- R-25.2.2 Format (decided 2026-12-09): `{alias}@{email.inbound_domain}`. The **alias** is chosen by the OWNER, unique across all firms, 3 to 32 characters (lower-case letters, digits, single hyphens, not at the start or end), and a short reserved list (`admin`, `info`, `support`, `postmaster` and the like) is refused. Unique means unique on the whole inbound domain, which other customers of the parser share: while the owner types, the screen says whether the name is free and offers free names to click (the same name with `-2`, `-3`… or the parser's own suggestions); saving checks again and refuses a name taken in the meantime with the same suggestions (decided 2026-12-21). A new firm starts with an alias made from its name (a number is added when it is taken). The address is **guessable**: that is accepted, because mail from unverified senders is held and never imported (25.4); the cap on held mail (`email.max_held`) is the exposure.
- R-25.2.3 **Change address** (OWNER only): the owner picks a new alias; the old address stops working immediately and mail to it is dropped. The dialog says so. Audited and emailed to all OWNERs like any sender change (25.3.3).
- R-25.2.4 There are no per-SP addresses in the MVP (decided 2026-12-07). Routing to the SP is done from the document (25.5). The model must not prevent per-SP addresses later.
- R-25.2.5 The address only receives. The app never replies, bounces or confirms to the sender (no backscatter, no address probing). Mail to an unknown address on our domain is dropped silently.

## 25.3 Verified senders
- R-25.3.1 A rule is either a full email address (`EMAIL`) or a whole domain (`DOMAIN`, the exact domain without subdomains). Optionally the rule names an SP ("Pošiljalac pripada SP-u"), which is then the first routing hint (25.5).
- R-25.3.2 Domain rules for public mail services (gmail.com, outlook.com, hotmail.com, yahoo.com, icloud.com, proton.me and the like; list in config `email.public_domains`) are refused with: "Bilo ko može otvoriti adresu na ovom domenu. Dodajte punu email adresu osobe."
- R-25.3.3 Who manages them: OWNER and ACCOUNTANT. An ACCOUNTANT can bind a sender only to SPs assigned to them. Every change (add, remove, address replaced) is audited and **emailed to all OWNERs**, a notification that cannot be switched off (it is how a hijacked member account gets noticed).
- R-25.3.4 Suggested senders: when an SP is onboarded, its contact email and its SP-user login email are offered as verified senders bound to that SP (one click, not automatic).
- R-25.3.5 **Being on the list is not enough.** The email must also be **proven** to come from that sender: a DMARC pass, or a valid DKIM signature aligned with the From domain. SPF alone never proves it. Mail from a listed sender that is not proven is held with the reason "Nismo mogli potvrditi da je poruka zaista poslana sa {domain}".
- R-25.3.6 The sender is the single address in the `From` header. `Reply-To`, `Sender` and the envelope sender never approve anything. A missing From, or more than one, counts as unverified.

## 25.4 What happens to an email
| Sender verified | Proven | Result |
|---|---|---|
| yes | yes | The attachments are checked (25.6) and imported (25.5). |
| yes | no | **Held**, reason "not proven". |
| no | any | **Held**, reason "unverified sender". (Decided 2026-12-07: unknown senders are never thrown away automatically; a person decides.) |

A held email appears in **Email inbox → Na čekanju** with its sender, subject, received time and file names (files can be previewed). Actions:
- **Odobri jednom** (import this email only).
- **Odobri i dodaj pošiljaoca** (adds an `EMAIL` rule, optionally bound to an SP, then imports). A `DOMAIN` rule can be chosen instead when the domain is not public.
- **Odbij** (decline: the email moves to the log as declined). Its files are kept for `email.declined_undo_days` = 7 days, never past the day a held email would expire. Until then it can still be approved with **Odobri jednom** or **Odobri i dodaj pošiljaoca**; the screen shows the day the files are deleted. After that the files are gone and it can no longer be approved: the screen says so and offers **Dodaj pošiljaoca**, so the sender's next email is imported. (Decided 2026-12-22.)
- **Odbij i blokiraj** (final: the files are deleted at once; also adds the sender to a firm block list: its future mail is declined without being held).

Held emails expire after `email.held_days` = 30 days (files deleted, status EXPIRED). At most `email.max_held` = 50 held emails per firm; beyond that new unverified mail is declined with reason "too many waiting", and OWNERs are notified.

## 25.5 Which SP a document belongs to
Every accepted attachment is parsed **first** (statement parsing 11, or invoice/bill scanning 09) and **then** attributed, so the data needed for routing is read from the document itself. The rules are checked in this order; the first that gives exactly one SP wins:

1. **The sender is bound to an SP** (R-25.3.1).
2. **Statements:** the account number or IBAN in the statement header (+ currency when the SP has the account in several currencies) matches one of the SP's business accounts (05 step 3, 11.7). This reuses the bulk-upload rule of 11.2.
3. **Invoices and bills:** the JIB on the SP's own side matches an SP of the firm (the buyer for a supplier bill, the seller for an issued invoice). If no JIB matches, the SP's account number printed as payment instructions on an issued invoice is used.
4. Nothing matches, or more than one SP matches → **Unassigned**.

- R-25.5.1 Matching is only ever against SPs **of the firm that owns the address**. A document can never land in another firm, whatever it contains.
- R-25.5.2 Disabled or closed SPs are not candidates. A paused SP is (statements still arrive).
- R-25.5.3 The document kind (statement, issued invoice, supplier bill) is worked out by the parser. "Not a statement or invoice" is a valid outcome: the file goes to Unassigned with the kind "Ostalo", and the accountant can attach it to an SP's documents or decline it.
- R-25.5.4 What an attributed document becomes:
  - **Statement:** a parsed statement in the SP's Izvodi, from there exactly as an upload (warnings, corrections, balance check, booking, matching).
  - **Issued invoice / supplier bill:** a document **Za potvrdu** (to confirm) in the SP's Fakture or Troškovi and in Email inbox. Opening it shows the review form of 9.3 step 4 (fields with confidence markers, the PDF beside it). Nothing reaches the books until a member confirms it, the same rule as a scanned upload. Duplicate checks (9.4) run before it is shown.

### 25.5a Manual assignment (Nedodijeljeno)
This is the normal path when the accountant has not yet entered an SP's bank accounts or JIB (decided 2026-12-07).
- The Unassigned tab lists each document: received, from, file, kind, what was read (bank, account number, period or customer/supplier, number, total) and why it is unassigned ("Račun 562-… nije upisan ni kod jednog SP-a", "Dva SP-a imaju isti JIB").
- **Dodijeli SP-u** opens an SP picker (type-ahead, the accountant's own SPs first). On confirm:
  - Statements: the account from the header is **added to that SP** (`origin = STATEMENT`, as 11.7) unless it already belongs to another SP, in which case the dialog says so and nothing is added. The statement then follows the normal flow (warnings, balance check, matching).
  - Invoices and bills: if the SP has no JIB on file and the document shows one, the dialog offers "Sačuvaj JIB {x} za ovog SP-a" (checked by default).
  - The rule is pushed to VorxOS so the next document from the same account or JIB is routed automatically.
- **Odbaci** removes the document (with a reason: duplicate, not ours, other), and the file is deleted.
- An ACCOUNTANT sees only Unassigned items they can act on: all of them (the firm address is shared), but the picker offers only their assigned SPs. OWNERs see and can assign everything. SP users never see Unassigned.
- When a bank account or JIB is added to an SP later (onboarding, edit), the open Unassigned items are re-checked and those that now match are assigned automatically. The activity log says "Automatski dodijeljeno nakon unosa računa".

## 25.6 Files that are accepted
- Attachments only. The email body is never read, stored or shown; links in it are never followed.
- PDF, PNG, JPEG (by content, not by name). Statements: PDF only (11.2). Up to `email.max_attachments` = 10 files per email, `email.max_file_mb` = 25 MB each. Inline pictures and images under 30 KB (signatures, logos) are skipped.
- Every file is virus-scanned. One infected file → the whole email is rejected and nothing is kept.
- A file with the same content already received through the firm address in the last 30 days is skipped as a repeat (people forward the same mail twice). The duplicate rules of 9.4 and 11.5 still apply after parsing.
- Password-protected PDFs, too many pages and unsupported content fail at parsing with the reasons of 11.2, and appear in Email inbox with that reason.

## 25.7 Cost
- Statements use the firm's statement quota (11.3), invoices and bills the firm's credits (9.2), exactly as an upload would. Both are pooled per firm, so the cost is known before the SP is.
- **Default (Q-EM-01):** documents from verified senders are parsed **automatically** without the confirmation dialog of 9.3, because nobody is there to confirm. The firm setting "Automatski skeniraj fakture iz emaila" (on by default, OWNER only) switches it off; then invoices and bills wait in Email inbox as "Čeka skeniranje" and are scanned with the normal confirmation. Statements are always parsed.
- When credits or quota run out, the email is held with the reason "Nema kredita" and OWNERs are notified. After a top-up, **Uvezi sada** imports it. Nothing retries by itself.
- The credit ledger records email scans like uploads, with `reason = SCAN`, `source = EMAIL`, member empty.
- Abuse limits per firm address (config): 60 emails per hour, 300 per day, 30 per sender per hour. If 30 emails in an hour fail (held or rejected), the address is **paused**, OWNERs are notified, and only an OWNER resumes it.

## 25.8 Retention (decided 2026-12-07)
- The **email** is short-lived: its log row (sender, subject, time, outcome, file names) is kept `email.log_retention_days` = 90 days, then deleted. Held and declined files go with it, or sooner (25.4). VorxOS deletes its copies of email-sourced files and parsed documents `email.provider_retention_days` = 90 days after receipt.
- The **documents** that became statements, invoices or bills are bookkeeping source documents. The app keeps them in its own storage for `retention.years` = 10, the same as an upload (23). Their history still says "Primljeno emailom od {sender}, {date}" after the email log row is gone.
- There is no mailbox to clean. No message is ever stored as a whole.

## 25.9 Screens
- **Email inbox** (firm level, menu row **Pošta** in the always-open group **Prijem**, next to Izvodi; OWNER and ACCOUNTANT): tabs `?tab=all|held|unassigned|blocked`, a list page per 11-ui-conventions. Columns: Primljeno · Od · Predmet · Fajlovi · SP · Rezultat · Razlog. The result links to the statement, invoice or bill. Filters: result, sender, SP, date. The held, unassigned and awaiting-scan items are also action items in "Čeka vas", tab Dokumenti (group Pošta, 06.3.2), which carries the badge.
- **Firm settings → Email uvoz:** a **status card** on top (decided 2026-12-09): *Nije spremno* (lists what is missing: address not yet active at VorxOS, no verified sender), *Čeka prvi email*, *Aktivno* (last email received) or *Pauzirano*. While it is *Nije spremno* the OWNER also sees a warning banner on the monthly overview linking here. Then the address (Copy, Replace address [OWNER]), verified senders (table: sender, kind, SP, added by, added on; add, remove), the block list, the auto-scan switch (25.7), Pause/Resume, and a **Pošalji probni email** helper that shows the next arriving email live.
- **SP workspace:** a card "Slanje dokumenata emailom" with the firm address, this SP's bound senders, and the last 5 documents received by email for this SP. SP users see the address and their own bound senders (read-only).
- **Document history** (statement, invoice, bill): "Primljeno emailom od ana@primjernet.ba, 07.12.2026 09:14".
- The onboarding wizard (05) ends with: "Recite klijentu da šalje izvode i račune na {address}" with a Copy button and an optional ready-made message text for the SP.

## 25.10 Notifications (slice 18 catalogue additions)
| Type | Trigger | Default channel | To | Severity |
|---|---|---|---|---|
| `email_held` | An email is waiting for approval (max one per firm per hour) | in-app + digest | A, O | INFO |
| `email_unassigned` | A document could not be attributed (max one per firm per hour) | in-app + digest | A, O | INFO |
| `email_imported` | A document was imported for an SP | in-app (folded into the SP's activity feed) | A | INFO |
| `email_no_credits` | An email was held for lack of credits or quota | in-app + email | O | WARNING |
| `email_paused` | The address was paused by the abuse limit | in-app + email | O | CRITICAL |
| `email_settings_changed` | Sender added or removed, address replaced, block list changed | email (always, cannot be switched off) | O | WARNING |

## 25.11 Acceptance
- AC-25.1 An email from a verified, proven sender with a statement for an SP whose account is on file creates a parsed statement in that SP's Izvodi within the normal parsing time, with the history line "Primljeno emailom od …".
- AC-25.2 The same email from an address not on the list appears under Na čekanju and creates nothing in any SP until a person approves it. "Odobri i dodaj pošiljaoca" makes the next email from that address import without holding.
- AC-25.2a A declined email can be approved for 7 days and then imports like a held one. After 7 days its files are deleted at the provider and approving is refused. One declined with "Odbij i blokiraj" can never be approved.
- AC-25.3 A verified From address with a failing DMARC and no aligned DKIM is held as "not proven", even though the address is on the list.
- AC-25.4 A statement for an account no SP has is parsed and appears under Nedodijeljeno with the account number shown. Assigning it to SP X adds the account to X; the next statement for that account goes to X automatically.
- AC-25.5 Entering an SP's bank account during onboarding auto-assigns the open Unassigned statements of that account.
- AC-25.6 A document naming the JIB of an SP of **another** firm is never attributed to that SP; it is Unassigned in the receiving firm.
- AC-25.7 Forwarding the same invoice twice imports it once; the second is "Ponovljen fajl" in the log and costs no credits.
- AC-25.8 An email with the EICAR test file is rejected and no file from it is stored.
- AC-25.9 No email is ever sent to a sender as a result of receiving their mail.
- AC-25.10 After 90 days the email log row and all held/declined files are gone; an imported invoice and its PDF are still there with the "Primljeno emailom" line.
- AC-25.11 Replacing the address makes mail to the old address disappear without trace, and OWNERs get an email about the change.
- AC-25.12 With auto-scan off, an emailed bill waits as "Čeka skeniranje" and is not charged until a member confirms the cost.
