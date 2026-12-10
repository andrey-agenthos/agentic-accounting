import { describe, expect, it } from 'vitest';
import { maskAmounts, maskBlocks, maskFileName } from './mask-preview';

describe('masked bulk preview', () => {
  it('masks every digit of amounts and percentages, keeps dates and periods', () => {
    expect(maskAmounts('Prihod u mjesecu: 3.716,08 KM, rashod: 120,50 KM (49% limita).')).toBe('Prihod u mjesecu: *.***,** KM, rashod: ***,** KM (**% limita).');
    expect(maskAmounts('20.12.2026')).toBe('20.12.2026');
    expect(maskAmounts('Novembar 2026')).toBe('Novembar 2026');
  });

  it('masks the name in the greeting and the amounts in the table', () => {
    const out = maskBlocks([
      { lines: ['Poštovani Zoran,', '', 'u nastavku su Vaše obaveze za Novembar 2026.'] },
      { table: { head: ['Obaveza', 'Period', 'Rok', 'Iznos'], rows: [['Doprinosi', 'Novembar 2026', '20.12.2026', '509,74 KM']], foot: ['Ukupno', '', '', '674,06 KM'], align: ['left', 'left', 'left', 'right'] } },
    ]);
    expect(out[0]).toEqual({ lines: ['Poštovani *****,', '', 'u nastavku su Vaše obaveze za Novembar 2026.'] });
    expect(out[1]).toMatchObject({ table: { rows: [['Doprinosi', 'Novembar 2026', '20.12.2026', '***,** KM']], foot: ['Ukupno', '', '', '***,** KM'] } });
  });

  it('hides the SP name in the slip file name', () => {
    expect(maskFileName('Uplatnice_AutoServis_Macak_2026-11.pdf')).toBe('Uplatnice_***_2026-11.pdf');
    expect(maskFileName('Obrazac_1002_2026-11.xml')).toBe('Obrazac_1002_2026-11.xml');
  });
});
