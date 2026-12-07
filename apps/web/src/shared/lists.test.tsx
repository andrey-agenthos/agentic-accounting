import { CellValue, cellText, type GridRow, type ListDefinition } from '@sp/ui';
import { createT, translate, type MessageKey } from '@sp/messages';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

// Every feature's static ListDefinition, discovered rather than listed, so a new screen is covered on arrival.
const modules = import.meta.glob('../features/*/definition.{ts,tsx}', { eager: true }) as Record<string, Record<string, unknown>>;
const lists: [string, ListDefinition][] = Object.entries(modules).flatMap(([path, mod]) =>
  Object.entries(mod)
    .filter(([, v]) => typeof v === 'object' && v !== null && 'tableKey' in v && 'columns' in v)
    .map(([name, v]) => [`${path.split('/')[2]}/${name}`, v as ListDefinition] as [string, ListDefinition]),
);

// `translate` falls back to the key itself when a catalog lacks it.
const has = (k: string) => translate('ba', k as MessageKey, { count: 1 }) !== k && translate('en', k as MessageKey, { count: 1 }) !== k;

describe('list definitions', () => {
  it('finds the screens', () => {
    expect(lists.length).toBeGreaterThanOrEqual(10);
  });

  describe.each(lists)('%s', (_name, def) => {
    const keys = def.columns.map((c) => c.key);

    it('has unique column keys and table key', () => {
      expect(new Set(keys).size).toBe(keys.length);
      expect(def.tableKey).toMatch(/^[a-z][a-z_-]*$/);
    });

    it('uses only message keys that exist in ba and en', () => {
      const used: string[] = [
        def.title, def.countLabel, def.searchPlaceholder, def.emptyTitle, def.emptyBody,
        ...def.columns.map((c) => c.header),
        ...def.columns.flatMap((c) => Object.values(c.statuses ?? {}).map((s) => s.label)),
        ...def.filterFields.map((f) => f.label),
        ...def.filterFields.flatMap((f) => (f.options ?? []).map((o) => o.label)),
        ...(def.statusTabs?.options ?? []).map((o) => o.label),
        ...(def.builtinViews ?? []).map((v) => v.label),
        ...(def.bulkActions ?? []).map((a) => a.label),
      ];
      expect(used.filter((k) => !has(k))).toEqual([]);
    });

    it('sorts and cards refer to real columns', () => {
      for (const s of def.defaultSort) expect(keys, `sort ${s.field}`).toContain(s.field);
      const card = def.card;
      for (const k of [card.title, card.subtitle, card.amount, card.badge, ...(card.meta ?? [])]) if (k) expect(keys, `card ${k}`).toContain(k);
    });

    it('marks money columns end-aligned or leaves them to the grid', () => {
      for (const c of def.columns.filter((c) => c.type === 'money')) expect(c.align === undefined || c.align === 'end').toBe(true);
    });
  });
});

describe('money in cells', () => {
  const money = { key: 'total', header: 'common.required', type: 'money', width: { default: 100, min: 80 } } as const;
  const t = createT('ba');

  it('renders a decimal string with the bosnian separators and KM, never as a JS number', () => {
    const row: GridRow = { id: '1', total: '12345.60', currency: 'BAM' };
    const { container } = render(<CellValue col={money} row={row} t={t} />);
    expect(container.textContent).toBe('12.345,60KM');
  });

  it('uses the row currency', () => {
    const row: GridRow = { id: '1', total: '10.00', currency: 'EUR' };
    expect(render(<CellValue col={money} row={row} t={t} />).container.textContent).toBe('10,00EUR');
  });

  it('uses a custom currency column when the definition names one', () => {
    const col = { ...money, currencyKey: 'ccy' } as const;
    const row: GridRow = { id: '1', total: '1.00', ccy: 'USD', currency: 'BAM' };
    expect(render(<CellValue col={col} row={row} t={t} />).container.textContent).toBe('1,00USD');
    expect(cellText(col, row, t)).toBe('1,00');
  });
});
