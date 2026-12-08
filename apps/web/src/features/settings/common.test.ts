import { createT } from '@sp/messages';
import { describe, expect, it } from 'vitest';
import { fieldError, numberExample } from './common';

describe('fieldError', () => {
  const t = createT('en');
  it('translates a message key', () => {
    expect(fieldError(t, 'settings.err_due_day')).toBe(t('settings.err_due_day'));
  });
  it('never shows raw schema text (a cleared number field is NaN)', () => {
    expect(fieldError(t, 'Invalid input: expected number, received NaN')).toBe(t('common.required'));
  });
  it('is undefined without an error', () => {
    expect(fieldError(t, undefined)).toBeUndefined();
  });
});

describe('numberExample', () => {
  it('pads the counter and fills the year', () => {
    expect(numberExample('{N}/{YYYY}', 3, 2026)).toBe('001/2026');
    expect(numberExample('P-{N}/{YY}', 4, 2026)).toBe('P-0001/26');
  });
  it('survives a cleared width field', () => {
    expect(numberExample('{N}', Number.NaN, 2026)).toBe('1');
  });
});
