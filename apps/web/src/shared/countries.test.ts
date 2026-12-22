import { createT } from '@sp/messages';
import { describe, expect, it } from 'vitest';
import { countryOptions, guessAddress } from './countries';

describe('countryOptions', () => {
  it('lists names, home country first, and keeps an unknown stored code', () => {
    expect(countryOptions(createT('ba'), 'ba')[0]).toEqual({ value: 'BA', label: 'Bosna i Hercegovina', hint: 'BA' });
    expect(countryOptions(createT('en'), 'en').find((o) => o.value === 'DE')?.label).toBe('Germany');
    expect(countryOptions(createT('ba'), 'ba', 'QQ')[0]?.value).toBe('QQ');
  });
  it('every country has a name in both languages', () => {
    for (const l of ['ba', 'en'] as const) for (const o of countryOptions(createT(l), l)) expect(o.label).toMatch(/\p{L}{3}/u);
  });
});

describe('guessAddress', () => {
  it('splits street, postal code and city', () => {
    expect(guessAddress({ address: 'Vidovdanska 5, 78000 Banja Luka' })).toEqual({ country: 'BA', address: 'Vidovdanska 5', city: 'Banja Luka', postal_code: '78000' });
    expect(guessAddress({ address: 'Vidovdanska 5 78000 Banja Luka' })).toEqual({ country: 'BA', address: 'Vidovdanska 5', city: 'Banja Luka', postal_code: '78000' });
    expect(guessAddress({ address: 'Vidovdanska 5\nBanja Luka\nBosna i Hercegovina' })).toMatchObject({ country: 'BA', address: 'Vidovdanska 5', city: 'Banja Luka' });
  });
  it('reads the country from a word, a code or the end of the address', () => {
    expect(guessAddress({ address: 'Knez Mihailova 1, 11000 Beograd, Srbija' })).toMatchObject({ country: 'RS', city: 'Beograd' });
    expect(guessAddress({ country: 'Njemačka' }).country).toBe('DE');
    expect(guessAddress({ country: 'de' }).country).toBe('DE');
    expect(guessAddress({ country: 'Republika Srpska' }).country).toBe('BA');
  });
  it('a JIB is a BiH company even when the scan says RS', () => {
    expect(guessAddress({ country: 'RS', tax_id: '4400000000001' }).country).toBe('BA');
  });
  it('leaves what it cannot split', () => {
    expect(guessAddress({ address: 'Vidovdanska 5' })).toEqual({ country: 'BA', address: 'Vidovdanska 5', city: '', postal_code: '' });
    expect(guessAddress({})).toEqual({ country: 'BA', address: '', city: '', postal_code: '' });
  });
});
