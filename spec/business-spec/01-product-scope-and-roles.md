# 01 · Product, scope, roles and naming

## 1.1 Product in one paragraph
An **accountant-first** web app for bookkeeping firms (knjigovodstvene agencije / biroi) that serve **small sole proprietors (samostalni preduzetnici, SP) in Republika Srpska**. The SP's **bank statement is the single source of truth.** The accountant uploads statements, and the system parses them, matches every line to invoices, expenses and tax or contribution obligations, fills the income book, recalculates taxes and contributions, and prepares the monthly payment package for the SP (slips, forms, fee). It asks a human only when it is not certain, and it learns from every answer. Target: **~1 minute of accountant time per SP per month** (today 30-60 minutes).

## 1.2 MVP scope
| In | Out (not built; do not design screens for it) |
|---|---|
| RS small SP (annual collected income ≤ 100,000 BAM) | SP over 100,000 BAM: **placeholder only** (slice 22) |
| Accountant firm registration, team, SP onboarding by the accountant, **SP login by invitation with a full workspace for the SP's own data** (decided 2026-12-07, see 1.4-1.5) | SP self-registration (an SP can only join when an accountant or owner invites them) |
| SP workspace: dashboard, customers (kupci), invoices (create and upload with OCR), expenses, bank statements, matching, income book, taxes and contributions, calculators, settings | Time tracking, benefits, news/content, feature voting, help/guides, Google Calendar, Gmail inbox import of statements |
| Accountant monthly overview, the "email everyone" obligations run, contributions XML per SP | Halcom/e-banking batch payment export (later, see 91-warnings) |
| Notifications (in-app and email) | Mobile apps (the web app must be responsive) |
| Subscription billing of the firm | Freelancers and FBiH/Brčko users (the current app has them; dropped, decided Q-SC-01) |

## 1.3 Glossary and naming (mandatory, never mix)
| Term (UI, ba) | Term (code) | Meaning |
|---|---|---|
| **Biro / Knjigovodstvena agencija** | `firm` | The accountant's company, the paying customer of this app. |
| **Član tima** | `firm_member` | A user who works in the firm. Roles: `OWNER`, `ACCOUNTANT`. |
| **Preduzetnik (SP)** | `sp` | The sole proprietor served by the firm. In the accountant UI the list is called "Preduzetnici", **never "Klijenti"**. |
| **Kupac** | `customer` | A customer of the SP, to whom the SP issues invoices. The SP's screens use "Kupci", **never "Klijenti"**. |
| Faktura / Predračun | `invoice` (`type` INVOICE / PROFORMA) | A document issued by the SP to a customer. |
| Ulazna faktura / Račun dobavljača | `expense_document` | A supplier bill received by the SP (uploaded/OCR). |
| Trošak | `expense` | A business outflow of the SP. |
| Izvod | `bank_statement` | A bank statement of one SP bank account for a period. |
| Stavka izvoda | `statement_line` | One transaction line. |
| Knjiga prihoda (KPR) | `income_book_entry` | The legal book of collected income of a small SP. |
| Obaveza | `obligation` | A monthly contribution, income tax, or service fee amount the SP owes. |
| Naknada biroa | `service_fee` | The firm's monthly fee to the SP. |
| Pitanje / Za potvrdu | `review_item` | Something the system needs a human to decide (slice 12). |
| Pravilo | `match_rule` | What the system learned from a human decision. |

The word "klijent" is not used in the UI at all (ambiguity). Decided Q-SC-02.

## 1.4 Roles and permissions
| Capability | Platform admin | Firm OWNER | Firm ACCOUNTANT | SP user (`sp_user`) |
|---|---|---|---|---|
| Manage config (slice 02), activity codes, plans (no UI in the MVP: versioned seed files and a CLI, see tech spec 02 §2.9) | ✔ | | | |
| Manage firm profile, billing, team | | ✔ | | |
| Invite or disable members, assign SPs | | ✔ | | |
| Onboard an SP, edit SP data, set the service fee | | ✔ | ✔ (own or assigned SPs) | read-only (SP data, bank accounts, activity type, fee) |
| **Invite, resend, revoke or disable an SP user** | | ✔ | ✔ (assigned SPs) | |
| Work in an SP workspace (all SP screens) | | ✔ (all SPs) | ✔ (assigned SPs) | ✔ **own SP only**, same screens and actions as the accountant except the rows marked read-only |
| Close a month, resolve review items | | ✔ | ✔ | ✔ (own SP; items marked accountant-only stay hidden, see Q-T-01) |
| Run "email all SPs" | | ✔ | ✔ (only own SPs are included) | |
| Offboard (end) an SP | | ✔ | | |
| Firm settings, subscription, team, other SPs | | ✔ | | ✘ |
| View the audit log | ✔ | ✔ | own actions | own SP, read-only |

Rules
- R-1.4.1 A firm has at least one active OWNER at all times. The last OWNER cannot be demoted, disabled or removed.
- R-1.4.2 An ACCOUNTANT sees only the SPs assigned to them (they are auto-assigned to SPs they onboard). An OWNER sees all SPs.
- R-1.4.3 Disabling a member keeps their audit history and unassigns their SPs. Those SPs become visible to OWNERs as "Nedodijeljeni".
- R-1.4.4 **Only an OWNER or an assigned ACCOUNTANT can create an SP user.** There is no public SP sign-up. The invitation is by email, single-use, valid `auth.invite_days` = 14 days, can be resent or revoked, and names the firm and the inviting accountant (flow in slice 05, §5.2a).
- R-1.4.5 An SP user sees and writes only their own SP (enforced by the API and, as a second layer, by the database). They never see other SPs, firm settings, billing or the team.
- R-1.4.6 Disabling an SP user ends all their sessions immediately. Their past actions stay in the audit log with their name.
- R-1.4.7 Both the accountant and the SP may change the same data. Every write stores the actor and every screen that shows a booking or decision shows who made it ("Računovođa" / "Preduzetnik" / "Automatski"). Concurrent edits are resolved by version check ("Podatak je u međuvremenu izmijenjen").

## 1.5 Acting on behalf of an SP (no impersonation)
- The accountant never logs in "as" the SP. The UI has an **SP context switcher**: choosing an SP opens that SP's workspace (URL contains the SP id, e.g. `/sp/{spId}/fakture`).
- Every write stores `actor_user_id` (the member or SP user), `actor_type` (`member`, `sp_user`, `system`), `sp_id`, `firm_id`, `at`, and `source` (`ui`, `automation`, `import`, `system`, `mcp`). The system's own automatic actions use actor `system` and are distinguishable in the UI ("Automatski").
- Data access is enforced server-side: a member may read or write an SP only if the SP belongs to the member's firm and (OWNER or assigned). An SP user only if the SP is their own.
- **SP login is in the MVP (changed 2026-12-07; the earlier draft reserved it).** An SP user logs in with their own account to a full workspace for their own SP: dashboard, customers, invoices, expenses, statements, review items addressed to them, income book, taxes and contributions, calculators, and the SP settings that are not read-only for them (01.4). The accountant still acts on the SP's behalf as before. The "no impersonation" rule stands: the accountant never logs in as the SP.
- The SP workspace uses the same screens as the accountant's SP-level menu (slice 06 §6.1) without the firm-level menu and without the SP switcher.

## 1.6 Success metrics (acceptance for the product)
- M-1 Median accountant time per SP per month ≤ 2 min (measure: time from opening the SP's monthly checklist to "Mjesec zatvoren").
- M-2 ≥ 95% of statement lines are resolved without a human after the SP's third month (learning effect). Measure per firm.
- M-3 0 incorrect auto-decisions that a human later reverses, per 1,000 lines (target; tracked as the "reversed auto decision" event).
- M-4 The "email all SPs" run for 100 SPs finishes in < 5 minutes with 0 manual steps per SP.

## 1.7 Language and locale
- UI languages: Bosnian Latin (`ba`, default) and English (`en`). Serbian Cyrillic is **not** in the MVP (decided Q-SC-03); all strings are in translation files so it can be added later. Official forms are rendered in the script the authority form uses.
- Timezone: `Europe/Sarajevo` for every "today", month boundary, quota period and deadline.
- Number format `1.234,56`; date format `dd.MM.yyyy` in every language, including English (deliberate: an RS legal context). See slice 21.
- Home currency: BAM (displayed as "KM").
