/**
 * Figures formatting (business spec 21.2). Same in every language:
 * amounts `1.234,56`, dates `dd.MM.yyyy`, minus sign U+2212. Never use Intl for these.
 */
export type FormatLocale = 'ba' | 'sr' | 'en';

const MINUS = '−';

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** "-1234.5" → "−1.234,50" with a fixed number of decimals. */
export function formatDecimal(value: string | number, decimals = 2): string {
  const text = typeof value === 'number' ? value.toFixed(decimals) : value;
  const negative = text.startsWith('-');
  const [intRaw = '0', fracRaw = ''] = (negative ? text.slice(1) : text).split('.');
  const frac = fracRaw.padEnd(decimals, '0').slice(0, decimals);
  const body = decimals > 0 ? `${group(intRaw)},${frac}` : group(intRaw);
  return negative && Number(text) !== 0 ? `${MINUS}${body}` : body;
}

export function formatInteger(value: number): string {
  return formatDecimal(Math.round(value), 0);
}

export function currencyLabel(currency: string): string {
  return currency === 'BAM' ? 'KM' : currency;
}

export function formatMoneyParts(amount: string, currency = 'BAM'): { number: string; currency: string } {
  return { number: formatDecimal(amount, 2), currency: currencyLabel(currency) };
}

export function formatMoney(amount: string, currency = 'BAM'): string {
  const parts = formatMoneyParts(amount, currency);
  return `${parts.number} ${parts.currency}`;
}

export function formatPercent(value: number, decimals = 0): string {
  return `${formatDecimal(value, decimals)}%`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-07" → "07.12.2026". Accepts date or ISO timestamp (shown in Europe/Sarajevo for timestamps). */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

export function formatShortDate(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Sarajevo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}`;
}

const MONTHS_BA = ['Januar', 'Februar', 'Mart', 'April', 'Maj', 'Juni', 'Juli', 'August', 'Septembar', 'Oktobar', 'Novembar', 'Decembar'] as const;
const MONTHS: Record<FormatLocale, readonly string[]> = {
  ba: MONTHS_BA,
  sr: MONTHS_BA,
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

export function formatMonth(year: number, month1to12: number, locale: FormatLocale): string {
  return `${MONTHS[locale][month1to12 - 1] ?? ''} ${year}`;
}

export function isoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Account number grouping `XXX-XXX-XXXXXXXX-XX` (21.2). */
export function formatAccount(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (d.length !== 16) return digits;
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 14)}-${d.slice(14)}`;
}
