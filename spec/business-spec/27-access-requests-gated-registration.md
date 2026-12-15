# 27 · Access requests (gated registration)

> Depends on: 05 (sign-up, verification, firm wizard), 23 (security, privacy). Changes: 05 §5.1 (public sign-up is no longer open by default).
> Decided 2026-12-15. Tech design: [tech 15](../tech-spec/15-access-requests.md).

## 27.1 Why
The product needs onboarding. An accountant who signs up alone meets an empty app, has to enter clients and opening state, and leaves without telling anyone. In a market this small each lost firm matters, and first impressions travel between accountants. So in the first phase a firm does not register by itself: it **asks for access**, the operator (the product owner) is alerted, contacts the person, and then lets them in. The first session is done together.

This is a phase, not a permanent rule. One switch returns the app to open sign-up (27.9).

## 27.2 Terms
| Term | Meaning |
|---|---|
| **Operator** | The person running the platform (today: the product owner). Not a firm role. Has no screen in the app except the review page (27.6). |
| **Requester** | An accountant asking for access for their firm. |
| **Access request** | The record of one ask: who, which firm, how to reach them, and its state. |
| **Registration mode** | Platform setting `registration.mode`: `request` (default) or `open`. |
| **Sign-up link** | The single-use personal link an approved requester uses to create the account. |

## 27.3 Registration modes
- R-27.1 `registration.mode = request` (default): nobody can create an owner account without a valid sign-up link. The sign-up page without a link shows the request form instead.
- R-27.2 `registration.mode = open`: behaviour of slice 05 §5.1 exactly as written there. The request form stays reachable by URL but nothing links to it.
- R-27.3 The mode never affects invitations. Team members (5.2) and SP users (5.2a) are invited by a firm and join as before in both modes.
- R-27.4 The mode never affects sign-in.
- R-27.5 "Sign up with Google" (5.1.1, not built yet): in `request` mode a Google sign-up with an unknown email is allowed only when an approved request exists for that Google-verified email. Otherwise the person is sent to the request form.

## 27.4 The request form (public)
Where: `/request-access`. Reached from the sign-in page ("Nemate nalog? Zatražite pristup") and from `/signup` when no sign-up link is present. Same split-screen layout as sign-in.

Heading and intro (ba): "Zatražite pristup" / "Aplikaciju podešavamo zajedno s vama. Ostavite podatke i javićemo vam se u roku od jednog radnog dana."

| Field | Required | Rule |
|---|---|---|
| First name | yes | 1 to 100 characters |
| Last name | yes | 1 to 100 characters |
| Email | yes | valid address, stored lower-case |
| Phone | yes | 6 to 40 characters; digits, spaces, `+`, `/`, `-`, `(`, `)` |
| Firm name (Naziv biroa) | yes | 1 to 200 characters |
| City (Grad) | no | up to 100 characters |
| Number of SPs you keep books for | yes | one of: `1-10`, `11-30`, `31-60`, `61-100`, `100+` |
| How do you work today (Čime trenutno radite) | no | free text, up to 200 characters (software name, Excel, paper) |
| Preferred contact | yes | one of: Phone, Viber, WhatsApp, Email. Default: Phone |
| Message | no | up to 1,000 characters |
| Consent | yes | checkbox: "Slažem se da me kontaktirate u vezi s ovim zahtjevom i prihvatam obavještenje o privatnosti." The time and the notice version are stored. |

- R-27.6 The form asks nothing else. No password, no username, no JIB: those come at sign-up and in the firm wizard.
- R-27.7 After submit the page shows a confirmation, the same for every outcome: "Hvala. Primili smo vaš zahtjev i javićemo vam se u roku od jednog radnog dana." It never says whether the email is already known.
- R-27.8 The requester gets a confirmation email with the same promise and a reply-to that reaches the operator.
- R-27.9 Spam protection: captcha as for sign-up (5.1.1), a hidden trap field that real people leave empty, at most `access.requests_per_ip_hour` = 5 per IP and `access.requests_per_email_day` = 3 per email.

### 27.4.1 The same email asks again
| Situation | What happens (the page always shows the normal confirmation) |
|---|---|
| A request with this email is waiting (`PENDING`) | Its fields are updated with the new values. No second alert, no second confirmation email. |
| A request with this email is approved and not used (`APPROVED`) | A fresh sign-up link is emailed to the requester; the old link stops working. |
| The last request was declined (`DECLINED`) | A new request is created. The alert tells the operator that an earlier one was declined and when. |
| The email already has a verified account | No request is created. The person gets an email: "Već imate nalog", with the sign-in link. |

## 27.5 Alerting the operator
- R-27.10 Every new request (and every re-request after a decline) alerts the operator **immediately**, by email, to every address in `access.operator_emails`.
- R-27.11 The alert contains everything from the form, the time, and one button: "Pregledaj zahtjev" (the review link, 27.6). Subject: "Novi zahtjev za pristup: {firm name} ({first name} {last name})".
- R-27.12 The operator is also told when an approved requester finishes registration (email verified): "{first name} {last name} ({firm name}) je završio/la registraciju." That is the cue for the onboarding call.
- R-27.13 A failed alert never fails the request: the request is stored first, the alert is sent after. Every request is also written to the application log with its review link, so no request is lost while real email is not configured.
- R-27.14 Service level the operator commits to: first contact within one working day. The product only states this promise; it does not enforce it. A reminder for requests waiting more than 24 hours is not in this version (27.11).
- Other channels (Telegram, Slack, SMS) are not in this version. The alert goes through one replaceable channel so another can be added without changing the flow.

## 27.6 Review (operator)
There is no platform admin screen (tech T-22). The operator works from the link in the alert email.

- R-27.15 The review link opens a page that shows the request: all form fields, when it arrived, its state, and the operator's note. The link is the credential; no sign-in is asked. It is valid `access.review_link_days` = 90 days.
- R-27.16 Opening the link changes nothing. Approving or declining needs a click on the page (mail scanners that open links must not be able to approve).
- R-27.17 Actions on the page:
  - **Odobri (Approve):** the request becomes `APPROVED`. A sign-up link is created (valid `auth.invite_days` = 14 days) and emailed to the requester. The page then shows the link with a "Kopiraj link" button and its expiry date, so the operator can also send it by Viber or read it out on a call.
  - **Odbij (Decline):** the request becomes `DECLINED`. **Nothing is sent to the requester**; the operator tells them personally if needed.
  - **Novi link (New link)** on an approved request: creates a fresh sign-up link, emails it, shows it. The old one stops working.
  - **Note:** free text, up to 1,000 characters, saved with either action ("zvao 15.12., dogovoren termin u petak").
- R-27.18 Changing one's mind is allowed until the requester has registered: a declined request can be approved, an approved one can be declined (its sign-up link stops working). A `REGISTERED` request is final and the page is read-only.
- R-27.19 A command-line fallback lists requests and approves or declines one by email address, printing the sign-up link. It is for the time before real email is configured and for emergencies.

## 27.7 Registering with a sign-up link
- R-27.20 The link opens the normal sign-up form (5.1.1) with first name, last name and email prefilled from the request. The **email cannot be changed** (it is the address the operator approved); the names can.
- R-27.21 The rest of 5.1 is unchanged: username, password, terms checkbox, then the 6-digit email code (5.1.2), then the firm wizard (5.1.3). The code step stays even though the link was sent to that address, so there is one sign-up path to maintain.
- R-27.22 "Change email" on the code screen (5.1.2) is not offered to a user who signed up through a sign-up link.
- R-27.23 The request becomes `REGISTERED` when the email code is accepted, not when the form is submitted. Until then the link keeps working, so a person who abandoned the code step can start again within the 14 days (5.1.2 already replaces an unverified account with the same address).
- R-27.23a **Wizard prefill.** Step 1 of the firm wizard (5.1.3) opens with the firm name, phone and city already filled from the request, so the person is not asked twice. They are ordinary editable values: the user can change any of them before saving. The firm email is prefilled with the account email as before. JIB, address and municipality are never prefilled (the request does not hold them; the city is free text and the municipality is a separate field). The prefill applies only while the user has no firm yet; once step 1 is saved the firm's own data is shown.
- R-27.24 A wrong, expired, used or revoked link shows: "Ovaj link više ne važi. Zatražite novi." with a button to the request form. It never says which of the four it was.
- R-27.25 In `request` mode, sign-up without a valid link is refused by the server too, not only hidden in the UI.

## 27.8 States
| State | Meaning | Can become |
|---|---|---|
| `PENDING` | Waiting for the operator | `APPROVED`, `DECLINED` |
| `APPROVED` | Sign-up link issued | `REGISTERED`, `DECLINED`, `APPROVED` again (new link) |
| `DECLINED` | Operator said no | `APPROVED` |
| `REGISTERED` | Requester verified their email; account exists | final |

An approved request whose link expired stays `APPROVED`; "New link" or a repeated request (27.4.1) revives it. There is no separate expired state.

## 27.9 Opening registration later
Set `registration.mode = open`. No data change is needed. Requests still waiting stay reviewable; their sign-up links keep working. Suggested trigger for the switch: the onboarding call no longer adds anything the app could not walk a person through, or requests arrive faster than they can be answered.

## 27.10 Privacy and retention
- The request holds personal data (name, email, phone). Purpose: answering the request. Legal basis: the consent given on the form (23.2).
- R-27.26 Declined requests, and approved requests never used, are deleted `access.retention_months` = 12 months after their last change. Registered requests are kept (they record how the firm came in). Waiting requests are never deleted automatically.
- R-27.27 The requester can ask for deletion by replying to any email of this flow; the operator deletes with the command-line tool.
- The privacy notice names this processing. The notice version accepted is stored on the request.

## 27.11 Not in this version
A list screen of all requests · the operator creating the firm for the requester · a reminder for requests waiting over 24 hours · Telegram, Slack or SMS alerts · a public demo linked from the request page (Q-AR-03) · a decline email to the requester · a waitlist position · referral codes · skipping the email code for sign-up links.

## 27.12 Config keys
| Key | Default | Meaning |
|---|---|---|
| `registration.mode` | `request` | `request` or `open` (27.3) |
| `access.operator_emails` | empty | Who is alerted (27.5). Empty: requests are only logged |
| `access.review_link_days` | 90 | Validity of the review link |
| `auth.invite_days` | 14 | Validity of the sign-up link (shared with invitations) |
| `access.requests_per_ip_hour` | 5 | Rate limit |
| `access.requests_per_email_day` | 3 | Rate limit |
| `access.retention_months` | 12 | 27.10 |

## 27.13 Acceptance
- AC-27.1 In `request` mode, `/signup` without a link shows the request form, and a direct sign-up call to the server without a link is refused.
- AC-27.2 Submitting the form stores a `PENDING` request, emails the operator an alert with all fields and a review link, and emails the requester a confirmation.
- AC-27.3 Opening the review link ten times changes nothing. Clicking "Odobri" makes the request `APPROVED`, emails the requester a sign-up link and shows the same link on the page.
- AC-27.4 The sign-up link opens the sign-up form with names and email prefilled and the email locked. After username, password, terms and the 6-digit code, the user lands in the firm wizard and the request is `REGISTERED`. The operator gets the "finished registration" email.
- AC-27.4a In the firm wizard, step 1 shows the firm name, phone and city from the request, editable. A user who signed up in `open` mode, or by invitation, sees them empty as before.
- AC-27.5 The sign-up link does not work a second time after registration, after "Novi link", after "Odbij", or after 14 days. Each case shows the same "link no longer valid" message.
- AC-27.6 Signing up through a link with a different email than the approved one is refused.
- AC-27.7 A second submit with the same email while `PENDING` updates the request and sends no second alert. A submit from an email that already has a verified account creates no request, and the page shows the normal confirmation.
- AC-27.8 "Odbij" sends nothing to the requester. A declined request can later be approved.
- AC-27.9 With the alert email failing, the request is still stored and its review link is in the log.
- AC-27.10 The sixth request from one IP within an hour is refused with the rate-limit message. A submit with the trap field filled stores nothing and shows the normal confirmation.
- AC-27.11 An invited team member and an invited SP user can join while the mode is `request`.
- AC-27.12 With `registration.mode = open`, slice 05 §5.1 works exactly as before this slice, and the sign-in page links to `/signup`.
- AC-27.13 Every screen of this slice works in `ba` and `en`, at desktop and phone width.

## 27.14 Questions (build with the default)
| ID | Question | Default |
|---|---|---|
| Q-AR-01 | Should the operator get a reminder for requests waiting over 24 hours? | No, not in this version |
| Q-AR-02 | Should a declined requester get an email? | No; the operator tells them personally |
| Q-AR-03 | Should the request page link to a public demo workspace? | No; a demo needs its own decision on shared credentials and reset |
| Q-AR-04 | Should a sign-up link skip the 6-digit code (the link already proves the address)? | No; one sign-up path. Revisit if requesters complain |
| Q-AR-05 | Alert channel besides email (Telegram, Viber bot)? | Email only; the channel is replaceable |
