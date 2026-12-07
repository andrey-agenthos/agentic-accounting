import { createT } from '@sp/messages';
import { describe, expect, it } from 'vitest';
import { fieldError } from './common';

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
