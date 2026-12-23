import { describe, expect, it } from 'vitest';
import { ba } from './ba';
import { en } from './en';
import { BCP47, createT, translate } from './index';

// Argument names only: `{name}` and `{name, plural, ...}`, not plural branch bodies.
const placeholders = (s: string) => [...new Set([...s.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1]!))].sort();
const SAMPLE = new Proxy({}, { get: (_t, k) => (k === 'count' ? 1 : 'x'), has: () => true }) as Record<string, string | number>;

describe('catalog parity', () => {
  it('has the same keys in ba and en', () => {
    const b = Object.keys(ba), e = Object.keys(en);
    expect(b.filter((k) => !(k in en))).toEqual([]);
    expect(e.filter((k) => !(k in ba))).toEqual([]);
  });

  it('has no empty messages', () => {
    for (const [k, v] of Object.entries({ ...ba })) expect(v.trim(), k).not.toBe('');
    for (const [k, v] of Object.entries({ ...en })) expect(v.trim(), k).not.toBe('');
  });

  it('uses the same ICU arguments in both languages', () => {
    const bad = Object.keys(ba).filter((k) => JSON.stringify(placeholders((ba as Record<string, string>)[k]!)) !== JSON.stringify(placeholders((en as Record<string, string>)[k]!)));
    expect(bad).toEqual([]);
  });

  it('every message parses as ICU', () => {
    for (const k of Object.keys(ba)) {
      expect(() => translate('ba', k as never, SAMPLE), k).not.toThrow();
      expect(() => translate('en', k as never, SAMPLE), k).not.toThrow();
    }
  });
});

describe('ICU formatting', () => {
  it('uses Bosnian plural forms', () => {
    const t = createT('ba');
    expect(t('bulk.done', { count: 1 })).toContain('1 stavku');
    expect(t('bulk.done', { count: 3 })).toContain('3 stavke');
    expect(t('bulk.done', { count: 7 })).toContain('7 stavki');
    expect(t('bulk.done', { count: 21 })).toContain('21 stavku');
  });

  it('uses English plural forms', () => {
    const t = createT('en');
    expect(t('bulk.done', { count: 1 })).toMatch(/1 item/);
    expect(t('bulk.done', { count: 2 })).toMatch(/2 items/);
  });

  it('substitutes named arguments', () => {
    expect(createT('en')('dash.greeting_evening' as never, { name: 'Marko' })).toContain('Marko');
  });

  it('shows Bosnian month names, never M01', () => {
    const label = new Date(Date.UTC(2026, 0, 1)).toLocaleString(BCP47.ba, { month: 'long', timeZone: 'UTC' });
    expect(label).not.toMatch(/^M\d+$/);
  });
});

/** Business 28.7: one word per meaning. The left column of that table is the only form allowed in the catalogs. */
describe('vocabulary (business 28.7)', () => {
  const FORBIDDEN = ['Treba akcija', 'Traže pažnju', 'Treba riješiti', 'Treba uraditi', 'Hitno', 'Obaviješten', 'Čeka se uplata'];
  // "Otvoreno" still names an open record (invoice, statement file, tax state, customer balance), never work waiting for the member.
  // "Otvoreno" as work is one thing only: the menu group of all open work, whoever has the move (business R-30.6).
  const OPEN_RECORD = ['nav.open_work', 'statement_files.warning_open', 'customers.col.open', 'invoices.detail_open', 'taxes.state.OPEN'];

  it('has no word of the right-hand column in the Bosnian catalog', () => {
    for (const [k, v] of Object.entries(ba)) {
      for (const w of FORBIDDEN) expect(v, `${k} says "${w}"`).not.toContain(w);
      expect(v, `${k} shows a raw month`).not.toMatch(/\b20\d\d-\d\d\b/);
    }
    const open = Object.entries(ba).filter(([, v]) => v.includes('Otvoreno')).map(([k]) => k).sort();
    expect(open).toEqual([...OPEN_RECORD].sort());
  });

  it('keeps no key of the severity words or the old item pairs', () => {
    const dead = Object.keys(ba).filter((k) => /^(attention\.severity\.|attention\.item\.|overview_issue\.)/.test(k));
    expect(dead).toEqual([]);
  });
});
