import IntlMessageFormat from 'intl-messageformat';
import { ba } from './ba';
import { en } from './en';
import { sr } from './sr';

export type Locale = 'ba' | 'sr' | 'en';
export const LOCALES: readonly Locale[] = ['en', 'ba', 'sr'];
export type MessageKey = keyof typeof ba;
export type MessageParams = Record<string, string | number | Date>;

/** UI key `ba` is Bosnian Latin; its BCP 47 tag is `bs-Latn-BA` (`ba` would be Bashkir). */
const BOSNIAN = 'bs-Latn-BA';

/**
 * Some runtimes (small-icu builds, Electron) ship no Bosnian date data and print months as "M01". Serbian Latin has the
 * same month names, number format and plural rules, so it stands in where Bosnian is not available.
 */
function resolveBosnian(): string {
  try {
    const probe = new Date(Date.UTC(2000, 0, 1)).toLocaleString(BOSNIAN, { month: 'long', timeZone: 'UTC' });
    return /^M\d+$/.test(probe) ? 'sr-Latn-BA' : BOSNIAN;
  } catch {
    return 'sr-Latn-BA';
  }
}

export const BCP47: Record<Locale, string> = { ba: resolveBosnian(), sr: 'sr-Latn-BA', en: 'en' };

const catalogs: Record<Locale, Record<MessageKey, string>> = { ba, sr, en };
const cache = new Map<string, IntlMessageFormat>();

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const source = catalogs[locale][key] ?? catalogs.ba[key] ?? key;
  const cacheKey = `${locale}:${key}`;
  let fmt = cache.get(cacheKey);
  if (!fmt) {
    fmt = new IntlMessageFormat(source, BCP47[locale]);
    cache.set(cacheKey, fmt);
  }
  return String(fmt.format(params));
}

/** Bosnian and Serbian Latin share one set of catalog-derived names (`name_ba`); only English has its own. */
export const isEnglish = (locale: Locale): boolean => locale === 'en';

export type TFunction = (key: MessageKey, params?: MessageParams) => string;
export function createT(locale: Locale): TFunction {
  return (key, params) => translate(locale, key, params);
}
