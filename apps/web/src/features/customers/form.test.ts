import { describe, expect, it } from 'vitest';
import { pairTypeAndCountry } from './form';

describe('pairTypeAndCountry', () => {
  it('a customer saved as foreign by mistake can be made domestic', () => {
    expect(pairTypeAndCountry({ type: 'FOREIGN', country: 'RS' }, { type: 'DOMESTIC_COMPANY' })).toEqual({ type: 'DOMESTIC_COMPANY', country: 'BA' });
    expect(pairTypeAndCountry({ type: 'FOREIGN', country: 'RS' }, { country: 'BA' })).toEqual({ type: 'DOMESTIC_COMPANY', country: 'BA' });
  });
  it('foreign needs a country other than BA', () => {
    expect(pairTypeAndCountry({ type: 'DOMESTIC_PERSON', country: 'BA' }, { type: 'FOREIGN' })).toEqual({ type: 'FOREIGN', country: '' });
    expect(pairTypeAndCountry({ type: 'DOMESTIC_PERSON', country: 'BA' }, { country: 'DE' })).toEqual({ type: 'FOREIGN', country: 'DE' });
  });
  it('keeps an individual when BA is picked again', () => {
    expect(pairTypeAndCountry({ type: 'DOMESTIC_PERSON', country: 'BA' }, { country: 'BA' }).type).toBe('DOMESTIC_PERSON');
  });
});
