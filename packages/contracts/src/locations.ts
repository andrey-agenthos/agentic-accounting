import { z } from 'zod';
import { IdSchema } from './common';
import { defineOperation } from './operation';

export const LOCATION_KINDS = ['ENTITY', 'CANTON'] as const;

/** A place a tax is paid in: an entity (root) or a canton under it. Hidden (soft-deleted) ones are never returned. */
export const LocationSchema = z.object({
  id: IdSchema,
  parent_id: IdSchema.nullable(),
  kind: z.enum(LOCATION_KINDS),
  name: z.string(),
  is_default: z.boolean(),
  /** The accounts public revenue is paid to (Republika Srpska); empty elsewhere. */
  public_revenue_accounts: z.array(z.object({ order: z.number().int(), bank_name: z.string(), account_number: z.string() })),
});
export type Location = z.infer<typeof LocationSchema>;

/** `code` is the 3-digit code printed on every payment slip and tax form. */
export const MunicipalitySchema = z.object({ id: IdSchema, location_id: IdSchema, code: z.string(), name: z.string() });
export type Municipality = z.infer<typeof MunicipalitySchema>;

export const locationsList = defineOperation({
  name: 'locations.list', method: 'GET', path: '/locations', scope: 'user',
  output: z.array(LocationSchema), read: true, errors: [],
});
/** Every municipality of the live locations, ordered by name. */
export const municipalitiesList = defineOperation({
  name: 'municipalities.list', method: 'GET', path: '/municipalities', scope: 'user',
  output: z.array(MunicipalitySchema), read: true, errors: [],
});
