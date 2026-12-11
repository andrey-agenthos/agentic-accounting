/**
 * SP category, PDV status and the books each SP keeps (business 26.1-26.2). These two flags are stored on every SP and
 * every branch in the app goes through the helpers below; nothing guesses the category from income or books (R-26.1.0).
 */

/** "Mali preduzetnik" (lump-sum tax, income book only) or "Veći preduzetnik" (keeps the business books). */
export const TAX_REGIMES = ['SMALL_LUMP_SUM', 'STANDARD'] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];
export const PDV_STATUSES = ['NOT_IN_PDV', 'IN_PDV'] as const;
export type PdvStatus = (typeof PDV_STATUSES)[number];

/** Knjiga prihoda, Knjiga rashoda, Knjiga potraživanja i obaveza, Knjiga stalnih sredstava. */
export const BOOK_KEYS = ['KPR', 'KR', 'KPO', 'KSS'] as const;
export type BookKey = (typeof BOOK_KEYS)[number];

/** The layouts of the income book over the same data (26.3); one firm setting picks one. */
export const INCOME_BOOK_VERSIONS = ['V1', 'V2'] as const;
export type IncomeBookVersion = (typeof INCOME_BOOK_VERSIONS)[number];

type Flags = { tax_regime: TaxRegime; pdv_status: PdvStatus };

export const isSmallSp = (sp: Pick<Flags, 'tax_regime'>): boolean => sp.tax_regime === 'SMALL_LUMP_SUM';
export const isInPdv = (sp: Pick<Flags, 'pdv_status'>): boolean => sp.pdv_status === 'IN_PDV';

/** A small SP keeps the income book only; a bigger one keeps all four (26.2). */
export const booksFor = (sp: Pick<Flags, 'tax_regime'>): readonly BookKey[] => (isSmallSp(sp) ? ['KPR'] : BOOK_KEYS);

/** The one combination that is refused (R-26.1.1): a small entrepreneur is never in PDV. */
export const isValidCategory = (sp: Flags): boolean => !(isSmallSp(sp) && isInPdv(sp));

/** BiH PDV number: 12 digits (the JIB without its leading 4). */
export const isValidPdvNumber = (value: string): boolean => /^\d{12}$/.test(value);
