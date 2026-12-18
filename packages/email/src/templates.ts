import { formatDate, formatMoney, formatMonth, formatPercent } from '@sp/domain';
import { translate, type Locale, type MessageKey } from '@sp/messages';
import type { ObligationKind } from '@sp/contracts';
import { blocksToText, note, para, promoteAction, table, userBlocks, type Block, type Composed, type MailBlock } from './blocks';

const make = (subject: string, blocks: MailBlock[], heading?: string): Composed => ({ subject, blocks, text: blocksToText(blocks), ...(heading ? { heading } : {}) });
const tr = (locale: Locale, key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);

/** Invitation of a team member or of an SP (business 03). */
export function invitationEmail(i: { kind: 'member' | 'sp'; firm: string; inviter: string; role: string; sp: string; link: string; expires: string }, locale: Locale = 'ba'): Composed {
  const params = { firm: i.firm, inviter: i.inviter, role: i.role, sp: i.sp, link: i.link };
  return make(tr(locale, `email.invite_${i.kind}_subject`, params), [
    ...promoteAction(userBlocks(tr(locale, `email.invite_${i.kind}_body`, params)), tr(locale, 'email.action.accept')),
    note(tr(locale, 'email.invite_footer', { date: i.expires })),
  ]);
}

// ── Access requests (business 27, tech spec 15 §15.8) ───────────────────────────────────────────

export type AccessAlertInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  firm: string;
  city: string;
  band: string;
  tool: string;
  channel: string;
  message: string;
  time: string;
  link: string;
  /** The date an earlier request from this address was declined, when there was one. */
  previousDeclined?: string | null | undefined;
};

/** To the operator: a new request with everything from the form and the review link. Always Bosnian. */
export function accessRequestAlertEmail(i: AccessAlertInput, locale: Locale = 'ba'): Composed {
  const params = {
    first_name: i.firstName,
    last_name: i.lastName,
    email: i.email,
    phone: i.phone,
    firm: i.firm,
    city: i.city || '–',
    band: i.band,
    tool: i.tool || '–',
    channel: i.channel,
    message: i.message || '–',
    time: i.time,
    link: i.link,
  };
  const blocks = promoteAction(userBlocks(tr(locale, 'email.access_alert_body', params)), tr(locale, 'email.action.review'));
  if (i.previousDeclined)
    blocks.splice(
      1,
      0,
      para(tr(locale, 'email.access_alert_previous', { date: i.previousDeclined })),
    );
  return make(tr(locale, 'email.access_alert_subject', params), blocks);
}

/** To the requester: the request arrived; the promise of a reply within one working day. */
export function accessRequestReceivedEmail(
  i: { name: string; firm: string },
  locale: Locale = 'ba',
): Composed {
  return make(
    tr(locale, 'email.access_received_subject'),
    userBlocks(tr(locale, 'email.access_received_body', i)),
  );
}

/** To the requester: approved, with the personal sign-up link and its expiry date. */
export function accessApprovedEmail(
  i: { name: string; link: string; expires: string },
  locale: Locale = 'ba',
): Composed {
  return make(
    tr(locale, 'email.access_approved_subject'),
    promoteAction(
      userBlocks(tr(locale, 'email.access_approved_body', { name: i.name, link: i.link, date: i.expires })),
      tr(locale, 'email.action.open_account'),
    ),
  );
}

/** To the requester whose address already has a verified account: no request, the sign-in link instead. */
export function accessAlreadyRegisteredEmail(i: { link: string }, locale: Locale = 'ba'): Composed {
  return make(
    tr(locale, 'email.access_exists_subject'),
    promoteAction(userBlocks(tr(locale, 'email.access_exists_body', i)), tr(locale, 'email.action.sign_in')),
  );
}

/** To the operator: an approved requester verified their email; the cue for the onboarding call. */
export function accessRegisteredAlertEmail(
  i: { firstName: string; lastName: string; firm: string; email: string; phone: string },
  locale: Locale = 'ba',
): Composed {
  const params = {
    first_name: i.firstName,
    last_name: i.lastName,
    firm: i.firm,
    email: i.email,
    phone: i.phone,
  };
  return make(
    tr(locale, 'email.access_registered_subject', params),
    userBlocks(tr(locale, 'email.access_registered_body', params)),
  );
}

/** The data export is ready (business 03 retention). */
export function exportReadyEmail(i: { file: string; hours: number }, locale: Locale = 'ba'): Composed {
  return make(tr(locale, 'email.export_ready_subject', i), userBlocks(tr(locale, 'email.export_ready_body', i)));
}

/** A notification (business 18): the title is the subject, the body, the action link and the settings footer. */
export function notificationEmail(i: { title: string; body: string; actionUrl?: string | null; settingsUrl?: string | null }, locale: Locale = 'ba'): Composed {
  const blocks: MailBlock[] = [...userBlocks(i.body)];
  if (i.actionUrl) blocks.push({ action: { label: tr(locale, 'email.action.open'), url: i.actionUrl, lead: [], lines: [i.actionUrl] } });
  if (i.settingsUrl) blocks.push(note(tr(locale, 'notifications.email.footer', { url: i.settingsUrl })));
  return make(i.title, blocks, i.title);
}

/** A message the user wrote (invoice, credit note, proforma, reminder: business 17.2.5). Subject and text go out as written. */
export function userMessageEmail(i: { subject: string; message: string }): Composed {
  return make(i.subject, userBlocks(i.message));
}

export type EmailLine = { kind: ObligationKind; period: string; amount: string; due: string; arrears: boolean };
export type ObligationsEmailInput = {
  firm: string;
  ownerFirstName: string;
  month: string;
  lines: EmailLine[];
  /** Month figures for the optional summary (business 8.3). */
  summary?: { income: string; expenses: string; ytd: string; percent: number } | undefined;
  /** How to pay the month's PDV to the UIO (business 26.5.1); absent until the slip account is configured. */
  vatPayment?: { recipient: string; account: string; revenueCode: string; reference: string; purpose: string; amount: string } | undefined;
  correction: boolean;
};
/** Its blocks are stored and previewed in the app (`MessageBody`), so they stay paragraphs and tables. */
export type ObligationsEmail = Omit<Composed, 'blocks'> & { blocks: Block[]; total: string; monthAmount: string };

const sum = (xs: string[]): string => (Math.round(xs.reduce((a, x) => a + Number(x), 0) * 100) / 100).toFixed(2);

/** The monthly obligations email of business 8.3. Bosnian, firm template defaults. */
export function obligationsEmail(i: ObligationsEmailInput, locale: Locale = 'ba'): ObligationsEmail {
  const [y, m] = i.month.split('-').map(Number) as [number, number];
  const monthLabel = formatMonth(y, m, locale);
  const own = i.lines.filter((l) => !l.arrears);
  const arrears = i.lines.filter((l) => l.arrears);
  const total = sum(i.lines.map((l) => l.amount));
  const period = (p: string) => { const [py, pm] = p.split('-').map(Number) as [number, number]; return formatMonth(py, pm, locale); };
  const row = (l: EmailLine) => [
    l.arrears ? tr(locale, 'email.obligations.arrears_row', { label: tr(locale, `obligation.kind.${l.kind}`) }) : tr(locale, `obligation.kind.${l.kind}`),
    period(l.period), formatDate(l.due), formatMoney(l.amount),
  ];
  const blocks: Block[] = [
    para(tr(locale, 'email.obligations.greeting', { name: i.ownerFirstName })),
    para(tr(locale, i.correction ? 'email.obligations.intro_correction' : 'email.obligations.intro', { month: monthLabel })),
    // This month first, then what is still unpaid from earlier months; the total row is what to pay now.
    table({
      head: ['col_kind', 'col_period', 'col_due', 'col_amount'].map((k) => tr(locale, `email.obligations.${k}`)),
      rows: [...own, ...arrears].map(row),
      foot: [tr(locale, 'email.obligations.total_label'), '', '', formatMoney(total)],
      align: ['left', 'left', 'left', 'right'],
    }),
  ];
  if (i.vatPayment) {
    const v = i.vatPayment;
    const acct = v.account.replace(/^(\d{3})(\d{3})(\d{8})(\d{2})$/, '$1-$2-$3-$4');
    blocks.push(para(tr(locale, 'email.obligations.vat_payment')));
    blocks.push(table({
      head: [tr(locale, 'email.obligations.vat_field'), tr(locale, 'email.obligations.vat_value')],
      rows: [
        [tr(locale, 'email.obligations.vat_recipient'), v.recipient],
        [tr(locale, 'email.obligations.vat_account'), acct],
        [tr(locale, 'email.obligations.vat_revenue_code'), v.revenueCode],
        [tr(locale, 'email.obligations.vat_reference'), v.reference],
        [tr(locale, 'email.obligations.vat_purpose'), v.purpose],
        [tr(locale, 'email.obligations.vat_amount'), formatMoney(v.amount)],
      ],
      align: ['left', 'left'],
    }));
  }
  if (i.summary) {
    blocks.push(para(tr(locale, 'email.obligations.summary', { income: formatMoney(i.summary.income), expenses: formatMoney(i.summary.expenses), ytd: formatMoney(i.summary.ytd), percent: formatPercent(i.summary.percent) })));
  }
  blocks.push(para(i.firm, tr(locale, 'email.obligations.footer')));
  const subject = tr(locale, i.correction ? 'email.obligations.subject_correction' : 'email.obligations.subject', { month: monthLabel, amount: formatMoney(total), firm: i.firm });
  return { subject, blocks, text: blocksToText(blocks), total, monthAmount: sum(own.map((l) => l.amount)) };
}
