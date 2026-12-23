import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTask, taskParam, validateFirmSearch } from './firm-search';

describe('firm search params (tech 11.15)', () => {
  it('ignores task and line without sp', () => {
    expect(validateFirmSearch({ task: 'invoice.new', line: 'x' })).toEqual({ sp: undefined, task: undefined, line: undefined });
    expect(validateFirmSearch({ sp: 'a', task: 'invoice.new', line: 'x' })).toEqual({ sp: 'a', task: 'invoice.new', line: 'x' });
  });
  it('parses kind and id and rejects unknown kinds', () => {
    expect(parseTask('invoice:42')).toEqual({ kind: 'invoice', id: '42' });
    expect(parseTask('invoice.new')).toEqual({ kind: 'invoice.new', id: undefined });
    expect(parseTask('document:7')).toEqual({ kind: 'document', id: '7' });
    expect(parseTask('nope:1')).toBeNull();
    expect(taskParam('expense.edit', '7')).toBe('expense.edit:7');
  });
});

/** UI-09: nothing on a firm page navigates into an SP workspace, except `OpenSpLink`. */
describe('UI-09 enforcement', () => {
  const root = join(__dirname, '..', 'features');
  const FIRM = ['attention', 'overview', 'firm-transactions', 'monthly-obligations', 'email-inbox', 'sps', 'sp-panel', 'notifications', 'waiting-statement', 'waiting-entrepreneur'];
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : []; });
  it('has no link into /sp/ outside OpenSpLink', () => {
    const offenders = FIRM.flatMap((d) => walk(join(root, d))).filter((f) => !f.endsWith('open-sp-link.tsx'))
      .filter((f) => /['"`]\/sp\/|to="\/sp\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
