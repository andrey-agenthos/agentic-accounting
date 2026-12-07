import { ApiError } from '@sp/api-client';
import { createT } from '@sp/messages';
import { describe, expect, it } from 'vitest';
import { errorText } from './error-text';

describe('errorText', () => {
  const t = createT('en');
  it('fills the params of the API message', () => {
    const e = new ApiError(409, 'TRIAL_SP_LIMIT', 'errors.TRIAL_SP_LIMIT', { max: 3 }, undefined, undefined);
    expect(errorText(t, e)).toContain('at most 3');
  });
  it('falls back to the generic message for unknown failures', () => {
    expect(errorText(t, new Error('x'))).toBe(t('errors.INTERNAL'));
  });
});
