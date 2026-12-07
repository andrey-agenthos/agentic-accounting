import { describe, expect, it } from 'vitest';
import { pct } from './format';

describe('pct', () => {
  it.each([['0.017', '1,7'], ['0.185', '18,5'], ['0.102', '10,2'], ['0.006', '0,6'], ['0.1', '10']])('%s -> %s', (rate, text) => {
    expect(pct(rate)).toBe(text);
  });
});
