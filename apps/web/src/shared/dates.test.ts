import { describe, expect, it } from 'vitest';
import { localizeParams } from './dates';

describe('localizeParams', () => {
  it('turns a YYYY-MM param into a month name', () => {
    expect(localizeParams({ period: '2026-11' }, 'ba')).toEqual({ period: 'Novembar 2026' });
    expect(localizeParams({ period: '2026-11' }, 'en')).toEqual({ period: 'November 2026' });
  });
  it('keeps other values', () => {
    expect(localizeParams({ name: 'x', n: 3, skip: null }, 'en')).toEqual({ name: 'x', n: 3 });
    expect(localizeParams(undefined, 'ba')).toEqual({});
  });
});
