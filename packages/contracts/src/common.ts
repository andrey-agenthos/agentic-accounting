import { z } from 'zod';

/** `-123.45`; never a JS number (tech spec 02 §2.7). */
export const MoneyStringSchema = z.string().regex(/^-?\d{1,12}\.\d{2}$/);
export type MoneyString = z.infer<typeof MoneyStringSchema>;

export const IdSchema = z.uuid();
export const CurrencySchema = z.enum(['BAM', 'EUR', 'USD']);
export type Currency = z.infer<typeof CurrencySchema>;

export const SpParamsSchema = z.object({ spId: IdSchema });
export type SpParams = z.infer<typeof SpParamsSchema>;
