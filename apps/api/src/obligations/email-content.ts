import { formatDate, formatMoney, formatMonth, formatPercent } from '@sp/domain';
import { translate, type MessageKey } from '@sp/messages';
import type { ObligationKind } from '@sp/contracts';

export type EmailLine = { kind: ObligationKind; period: string; amount: string; due: string; arrears: boolean };
export type EmailInput = {
  firm: string;
  ownerFirstName: string;
  month: string;
  lines: EmailLine[];
  /** Month figures for the optional summary (business 8.3). */
  summary?: { income: string; expenses: string; ytd: string; percent: number } | undefined;
  correction: boolean;
};
export type EmailContent = { subject: string; text: string; total: string; monthAmount: string };

const sum = (xs: string[]): string => (Math.round(xs.reduce((a, x) => a + Number(x), 0) * 100) / 100).toFixed(2);
const t = (key: string, params?: Record<string, string | number>) => translate('ba', key as MessageKey, params);

/** The email of business 8.3 as plain text (the PDF attachments land with the PDF package). Bosnian, firm template defaults. */
export function buildObligationsEmail(i: EmailInput): EmailContent {
  const [y, m] = i.month.split('-').map(Number) as [number, number];
  const monthLabel = formatMonth(y, m, 'ba');
  const own = i.lines.filter((l) => !l.arrears);
  const arrears = i.lines.filter((l) => l.arrears);
  const total = sum(i.lines.map((l) => l.amount));
  const fmt = (l: EmailLine) =>
    t('email.obligations.line', { label: t(`obligation.kind.${l.kind}`), period: l.period, amount: formatMoney(l.amount), due: formatDate(l.due) });
  const parts: string[] = [
    t('email.obligations.greeting', { name: i.ownerFirstName }),
    '',
    t(i.correction ? 'email.obligations.intro_correction' : 'email.obligations.intro', { month: monthLabel }),
    '',
    ...own.map(fmt),
  ];
  if (arrears.length > 0) parts.push('', t('email.obligations.arrears'), ...arrears.map(fmt));
  parts.push('', t('email.obligations.total', { amount: formatMoney(total) }));
  if (i.summary) {
    parts.push('', t('email.obligations.summary', { income: formatMoney(i.summary.income), expenses: formatMoney(i.summary.expenses), ytd: formatMoney(i.summary.ytd), percent: formatPercent(i.summary.percent) }));
  }
  parts.push('', i.firm, t('email.obligations.footer'));
  return {
    subject: t(i.correction ? 'email.obligations.subject_correction' : 'email.obligations.subject', { month: monthLabel, amount: formatMoney(total), firm: i.firm }),
    text: parts.join('\n'),
    total,
    monthAmount: sum(own.map((l) => l.amount)),
  };
}
