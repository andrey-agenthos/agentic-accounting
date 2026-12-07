import type { InvoiceType } from '@sp/contracts';

/** The SP's numbering setting "Numeracija" (business 17.2.2): one pattern per document type, a width, a yearly reset. */
export type NumberSetting = { pattern: string; width: number; resetYearly: boolean };

export const SEED_PATTERNS: Record<InvoiceType, string> = { INVOICE: '{N}/{YYYY}', PROFORMA: 'P-{N}/{YYYY}', CREDIT_NOTE: 'KO-{N}/{YYYY}' };
export const SEED_WIDTH = 3;

const TOKEN = /(\{YYYY\}|\{YY\}|\{N\})/;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `{YYYY}`, `{YY}` and `{N}` (zero padded to the width) around a free prefix and suffix. */
export function formatNumber(setting: NumberSetting, seq: number, issueDate: string): string {
  const year = issueDate.slice(0, 4);
  return setting.pattern
    .replaceAll('{YYYY}', year)
    .replaceAll('{YY}', year.slice(2))
    .replaceAll('{N}', String(seq).padStart(setting.width, '0'));
}

/**
 * The counter (and the year, when the pattern has one) of a number that follows the pattern. A number in any other
 * shape is a legacy free-text number and has no counter, so it never moves "next number".
 */
export function parseNumber(pattern: string, number: string): { seq: number; year?: number } | undefined {
  const parts = pattern.split(TOKEN);
  const order: string[] = [];
  const source = parts
    .map((part) => {
      if (part === '{N}') { order.push('N'); return '(\\d+)'; }
      if (part === '{YYYY}') { order.push('Y'); return '(\\d{4})'; }
      if (part === '{YY}') { order.push('y'); return '(\\d{2})'; }
      return escape(part);
    })
    .join('');
  const m = new RegExp(`^${source}$`).exec(number);
  if (!m || !order.includes('N')) return undefined;
  const at = (k: string): string | undefined => {
    const i = order.indexOf(k);
    return i < 0 ? undefined : m[i + 1];
  };
  const y4 = at('Y');
  const y2 = at('y');
  const year = y4 ? Number(y4) : y2 ? 2000 + Number(y2) : undefined;
  return { seq: Number(at('N')), ...(year === undefined ? {} : { year }) };
}

/** The series a number belongs to: the issue year, or one single series when the counter never resets. */
export const seriesYear = (issueDate: string, resetYearly: boolean): number => (resetYearly ? Number(issueDate.slice(0, 4)) : 0);
