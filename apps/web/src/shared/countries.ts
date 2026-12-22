import { BCP47, createT, type Locale, type MessageKey, type TFunction } from '@sp/messages';

/** ISO 3166-1 alpha-2 codes (plus XK). Names are `country.{code}` in the catalogs: Chrome's `Intl` has no Bosnian ones. */
const CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM ' +
  'PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');
/** Home first, then the neighbours an SP invoices most. */
const FIRST = ['BA', 'RS', 'HR', 'ME', 'SI'];

/** The country's name; a code outside the list (old data) is shown as it is. */
export const countryName = (code: string, t: TFunction): string => (CODES.includes(code) ? t(`country.${code}` as MessageKey) : code);

/** Options of the country picker: the name, with the code as the hint. `current` stays selectable even if it is not a known code. */
export function countryOptions(t: TFunction, locale: Locale, current?: string): { value: string; label: string; hint: string }[] {
  const option = (code: string) => ({ value: code, label: countryName(code, t), hint: code });
  const rest = CODES.filter((c) => !FIRST.includes(c)).map(option).sort((a, b) => a.label.localeCompare(b.label, BCP47[locale]));
  const unknown = current && !CODES.includes(current) ? [{ value: current, label: current, hint: '' }] : [];
  return [...unknown, ...FIRST.map(option), ...rest];
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
let byName: Map<string, string> | undefined;
function codeOfName(text: string): string | undefined {
  if (!byName) {
    byName = new Map([['bih', 'BA'], ['republika srpska', 'BA'], ['bosnia and herzegovina', 'BA']]);
    const add = (name: string, code: string) => { const key = fold(name); if (key && !byName!.has(key)) byName!.set(key, code); };
    for (const l of ['ba', 'en'] as const) { const t = createT(l); for (const c of CODES) add(countryName(c, t), c); }
    // Other languages an invoice may be written in, as far as the browser knows them.
    for (const l of ['hr', 'sr-Latn', 'de']) { const n = new Intl.DisplayNames([l], { type: 'region' }); for (const c of CODES) add(n.of(c) ?? '', c); }
  }
  return byName.get(fold(text));
}

/** A scanned counterparty address, split for the new customer form. Only a proposal: the user reviews it. */
export function guessAddress(x: { address?: string | null | undefined; country?: string | null | undefined; tax_id?: string | null | undefined }): { country: string; address: string; city: string; postal_code: string } {
  const parts = (x.address ?? '').split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  const trailing = parts.length > 1 ? codeOfName(parts.at(-1)!) : undefined;
  if (trailing) parts.pop();
  const scanned = x.country?.trim() ?? '';
  const code = CODES.includes(scanned.toUpperCase()) ? scanned.toUpperCase() : codeOfName(scanned);
  // A JIB (13 digits from 4) is a BiH company whatever the scan says: "RS" there means Republika Srpska, not Serbia.
  const country = /^4\d{12}$/.test(x.tax_id?.trim() ?? '') ? 'BA' : code ?? trailing ?? 'BA';

  const last = parts.at(-1) ?? '';
  const postal = /^(.*?)\s*\b(\d{4,5})\s+(\p{L}[\p{L} .'-]*)$/u.exec(last);
  if (postal) {
    parts.pop();
    if (postal[1]) parts.push(postal[1]);
    return { country, address: parts.join(', '), city: postal[3]!.trim(), postal_code: postal[2]! };
  }
  if (parts.length > 1 && /^\p{L}[\p{L} .'-]*$/u.test(last)) return { country, address: parts.slice(0, -1).join(', '), city: last, postal_code: '' };
  return { country, address: parts.join(', '), city: '', postal_code: '' };
}
