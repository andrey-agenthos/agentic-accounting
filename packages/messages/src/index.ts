import IntlMessageFormat from 'intl-messageformat';
import { ba } from './ba';
import { en } from './en';

export type Locale = 'ba' | 'en';
export type MessageKey = keyof typeof ba;
export type MessageParams = Record<string, string | number | Date>;

/** UI key `ba` is Bosnian Latin; its BCP 47 tag is `bs-Latn-BA` (`ba` would be Bashkir). */
export const BCP47: Record<Locale, string> = { ba: 'bs-Latn-BA', en: 'en' };

const catalogs: Record<Locale, Record<MessageKey, string>> = { ba, en };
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

export type TFunction = (key: MessageKey, params?: MessageParams) => string;
export function createT(locale: Locale): TFunction {
  return (key, params) => translate(locale, key, params);
}
