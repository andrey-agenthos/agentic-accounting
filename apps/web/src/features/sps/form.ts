import { ACTIVITY_TYPES, type PdvStatus, type SpFields, type SpRow, type TaxRegime } from '@sp/contracts';

/** Every field is a string (or boolean) while the user types; empty strings are dropped before validation and saving. */
export type SpForm = {
  name: string; jib: string; activity_code: string; activity_type: string; registration_date: string; municipality: string; municipality_id: string;
  address: string; city: string; postal_code: string; tax_regime: TaxRegime; pdv_status: PdvStatus; pdv_number: string; pdv_from: string;
  owner_name: string; jmbg: string; contact_email: string; second_email: string; phone: string; home_address: string; monthly_fee: string;
};

export const emptySpForm = (): SpForm => ({
  name: '', jib: '', activity_code: '', activity_type: '', registration_date: '', municipality: '', municipality_id: '', address: '', city: '', postal_code: '',
  tax_regime: 'SMALL_LUMP_SUM', pdv_status: 'NOT_IN_PDV', pdv_number: '', pdv_from: '', owner_name: '', jmbg: '', contact_email: '', second_email: '', phone: '',
  home_address: '', monthly_fee: '',
});

/** The JMBG is never sent back by the API, so the form starts empty for it and the field says "saved". */
export const rowToSpForm = (r: SpRow): SpForm => ({
  name: r.name, jib: r.jib ?? '', activity_code: r.activity_code ?? '', activity_type: r.activity_type ?? '',
  registration_date: r.registration_date ?? '', municipality: r.municipality ?? '', municipality_id: r.municipality_id ?? '', address: r.address ?? '', city: r.city ?? '',
  postal_code: r.postal_code ?? '', tax_regime: r.tax_regime, pdv_status: r.pdv_status, pdv_number: r.pdv_number ?? '', pdv_from: r.pdv_from ?? '', owner_name: r.owner_name,
  jmbg: '', contact_email: r.contact_email ?? '', second_email: r.second_email ?? '', phone: r.phone ?? '',
  home_address: r.home_address ?? '', monthly_fee: r.monthly_fee ?? '',
});

export function toSpFields(v: SpForm): SpFields {
  const out: Record<string, unknown> = {};
  for (const [k, value] of Object.entries(v)) {
    if (typeof value === 'string' ? value.trim() !== '' : true) out[k] = value;
  }
  // PDV number and date only mean something for an SP in PDV.
  if (out['pdv_status'] !== 'IN_PDV') { delete out['pdv_number']; delete out['pdv_from']; }
  if (typeof out['activity_type'] === 'string' && !(ACTIVITY_TYPES as readonly string[]).includes(out['activity_type'])) delete out['activity_type'];
  return out as SpFields;
}

export const STEP_FIELDS: Record<number, readonly (keyof SpForm)[]> = {
  1: ['name', 'jib', 'activity_code', 'activity_type', 'registration_date', 'municipality', 'municipality_id', 'address', 'city', 'postal_code', 'tax_regime', 'pdv_status', 'pdv_number', 'pdv_from'],
  2: ['owner_name', 'jmbg', 'contact_email', 'second_email', 'phone', 'home_address'],
  3: ['monthly_fee'],
};
