import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Slip } from '@sp/domain';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { TaxDetail } from '@sp/contracts';
import { buildSegments, calcContributions, readContributionRules } from '@sp/domain';
import { RsConfig } from '../config/rs-config';
import { FormsService, municipalityName } from '../service/forms.service';
import { Form1002Page1, Form1002Page2 } from './official/form-1002';
import { Form1007Doc } from './official/form-1007';
import { OfficialLayoutForms } from './official/official-layout';
import { pageTexts } from './official/tree-text';
import { OwnLayoutForms } from './own-layout';
import { isOfficialModel } from './ports';

/**
 * Golden tests of the OFFICIAL layouts. Sources of the expected values:
 *  - `__golden__/old-app-oracle.json`: produced by running the previous app's builders (`buildRsSpForm1002Xml`,
 *    `buildRsSpContributionSlipsData`, `buildRsSpIncomeTaxSlipData`, `buildRsSpForm1007Data`) on the same inputs;
 *  - the text goldens (`official_*.texts.json`): every text of the PDF in reading order, one list per page. Positions
 *    are not asserted: there is no PDF text extractor in the repo, so the layout itself is checked by eye (hand-over notes).
 * No official XSD or sample file was available (Q-T-10); the XML is compared with the previous app's output instead.
 * Set UPDATE_GOLDEN=1 to rewrite the text goldens after an intended change, then review the diff.
 */
const GOLDEN = fileURLToPath(new URL('./__golden__/', import.meta.url));
const oracle = JSON.parse(readFileSync(`${GOLDEN}old-app-oracle.json`, 'utf8')) as {
  xml1002: string; xml1002Sup: string; slips: Record<string, string>[]; taxSlip: Record<string, string>; data1007: { section2: Record<string, number> };
  data1002: { tableTotals: Record<string, number>; employerLiabilityVpCode: string };
};
function golden(name: string, actual: unknown): void {
  const path = `${GOLDEN}${name}`;
  const text = `${JSON.stringify(actual, null, 2)}\n`;
  if (process.env['UPDATE_GOLDEN'] || !existsSync(path)) {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(path, text);
  }
  expect(text).toBe(readFileSync(path, 'utf8'));
}
/** The XML of the previous app has no indentation; ours is indented, so both are compared without it. */
const compact = (xml: string): string => xml.replace(/^<\?xml[^>]*\?>\s*/, '').replace(/\n\s*/g, '');

const TODAY = '2026-12-07';
const config = new RsConfig();
const service = new FormsService(null as never, null as never, config, new OfficialLayoutForms());
const sp = {
  name: 'Test SP Marko Marković', ownerName: 'Marko Marković', jib: '4400000000001', jmbg: '0101990710008', address: 'Ulica Cara Dušana 1', city: 'Banja Luka',
  municipality: '014 Banja Luka', phone: '051123456', contactEmail: 'marko@example.test', registrationDate: '2020-01-01',
} as Parameters<typeof service.data1002>[0];

function contribution(year: number, month: number, events: Parameters<typeof buildSegments>[0]['events']): TaxDetail {
  const cfg = config.asOf(`${year}-${String(month).padStart(2, '0')}-01`);
  const r = calcContributions(year, month, buildSegments({ year, month, registrationDate: '2020-01-01', events }), readContributionRules(cfg, year));
  return {
    id: '00000000-0000-4000-8000-000000000001', kind: 'CONTRIBUTIONS', period_year: year, period_month: month, amount: r.total,
    breakdown: { kind: 'CONTRIBUTIONS', base: r.base, salary: r.salary, salary_year: r.salary_year, activity: 'PRIMARY', prorated: false, segments: r.segments },
  } as unknown as TaxDetail;
}
const primary = contribution(2026, 10, [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'PRIMARY' }]);
const split = contribution(2026, 6, [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'PRIMARY' }, { kind: 'ACTIVITY', on: '2026-06-11', activityType: 'SUPPLEMENTARY' }]);
const incomeTax = {
  id: '00000000-0000-4000-8000-000000000002', kind: 'INCOME_TAX', period_year: 2026, period_month: 10, amount: '60.00',
  breakdown: { kind: 'INCOME_TAX', income: '3000.00', ytd: '33000.00', prev_ytd: '30000.00', cum_ytd: '660.00', cum_prev: '600.00', bracket: { from: 30000, to: 50000, rate: 0.02 } },
} as unknown as TaxDetail;

describe('XML equals the previous app (element names, order, constants)', () => {
  const forms = new OfficialLayoutForms();
  it('PRIMARY month 2026-10', () => {
    expect(compact(forms.build1002(service.data1002(sp, primary, 'O', TODAY)).xml)).toBe(compact(oracle.xml1002));
  });
  it('the own layout writes the same XML', () => {
    expect(new OwnLayoutForms().build1002(service.data1002(sp, primary, 'O', TODAY)).xml).toBe(forms.build1002(service.data1002(sp, primary, 'O', TODAY)).xml);
  });
  it('SUPPLEMENTARY month: type 058, revenue code 712129, activity 2', () => {
    const sup = contribution(2026, 10, [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'SUPPLEMENTARY' }]);
    const xml = forms.build1002(service.data1002(sp, sup, 'O', TODAY)).xml;
    expect(xml).toContain('<VRSTA_PRIHODA>712129</VRSTA_PRIHODA>');
    expect(xml).toContain('<TIP_POSEBNE_ISPLATE>58</TIP_POSEBNE_ISPLATE>');
    expect(xml).toContain('<NACIN_OBAVLJANJA_SDJELATNOSTI>2</NACIN_OBAVLJANJA_SDJELATNOSTI>');
    // the previous app mapped SUPPLEMENTARY the same way (its fixture has other amounts, so only the constants are compared)
    expect(oracle.xml1002Sup).toContain('<VRSTA_PRIHODA>712129</VRSTA_PRIHODA>');
    expect(oracle.xml1002Sup).toContain('<TIP_POSEBNE_ISPLATE>58</TIP_POSEBNE_ISPLATE>');
    expect(oracle.xml1002Sup).toContain('<NACIN_OBAVLJANJA_SDJELATNOSTI>2</NACIN_OBAVLJANJA_SDJELATNOSTI>');
  });
});

describe('form 1002 data and totals', () => {
  it('rows 9-10 of page 1 are the DL6 totals as in the previous app', () => {
    const built = new OfficialLayoutForms().build1002(service.data1002(sp, primary, 'O', TODAY));
    if (!isOfficialModel(built.model) || built.model.code !== '1002') throw new Error('expected an official 1002 model');
    const texts = pageTexts(createElement(Form1002Page1, { d: built.model.data }))[0]!;
    // 1.644,30 | 304,20 | 167,72 | 27,95 | 9,87 | 509,74 | 0,00 | 0,00 | 1.134,56 (= old tableTotals.incomeTaxBase) | 0,00 | 1.134,56 | 0,00, twice (rows 9 and 10)
    const row = ['1.644,30', '304,20', '167,72', '27,95', '9,87', '509,74', '0,00', '0,00', '1.134,56', '0,00', '1.134,56', '0,00'];
    const at = texts.indexOf('Ukupni iznosi sa dodatnih listova DL6');
    expect(texts.slice(at + 1, at + 13)).toEqual(row);
    expect(oracle.data1002.tableTotals['incomeTaxBase']).toBe(1134.56);
    expect(texts).toContain(oracle.data1002.employerLiabilityVpCode);
  });
  it('a split month prints one DL6 row per segment and two liabilities', () => {
    const d = service.data1002(sp, split, 'O', TODAY);
    expect(d.activity).toBe('PRIMARY');
    const page2 = pageTexts(createElement(Form1002Page2, { d }))[0]!;
    expect(page2.filter((x) => x === '046' || x === '058')).toEqual(['046', '058']);
    const page1 = pageTexts(createElement(Form1002Page1, { d }))[0]!;
    expect(page1.filter((x) => /^0000712(199|129)$/.test(x))).toEqual(['0000712199', '0000712129']);
  });
  it('municipality name comes from the text after the code', () => {
    expect(municipalityName('014 Banja Luka', 'X')).toBe('Banja Luka');
    expect(municipalityName('014', 'Banja Luka')).toBe('Banja Luka');
  });
});

describe('text goldens of the official PDFs', () => {
  it('1002 (both pages)', () => {
    const d = service.data1002(sp, primary, 'O', TODAY);
    golden('official_1002_primary_2026-10.texts.json', [...pageTexts(createElement(Form1002Page1, { d })), ...pageTexts(createElement(Form1002Page2, { d }))]);
  });
  it('1002 split month', () => {
    const d = service.data1002(sp, split, 'O', TODAY);
    golden('official_1002_split_2026-06.texts.json', [...pageTexts(createElement(Form1002Page1, { d })), ...pageTexts(createElement(Form1002Page2, { d }))]);
  });
  it('1007', () => {
    const d = service.data1007(sp, incomeTax, 'O');
    const texts = pageTexts(createElement(Form1007Doc, { d }));
    golden('official_1007_2026-10.texts.json', texts);
    // the previous app's section 2 for the same stored tax: rows 1-4 = 3000, 60, 0, 60
    expect(oracle.data1007.section2).toEqual({ row1TotalCollectedIncome: 3000, row2CalculatedTax: 60, row3ControlTax: 0, row4TaxDifference: 60 });
    expect(texts[0]).toEqual(expect.arrayContaining(['3.000,00', '60,00']));
  });
});

describe('slips', () => {
  const cfg = config.asOf('2026-10-01');
  const account = '5670000000000000';
  it('contributions: one slip per revenue code, fields of the previous app (spec wording for recipient and purpose)', () => {
    const slips = service.buildSlips(sp, primary, account, cfg);
    expect(slips).toHaveLength(1);
    const old = oracle.slips[0]!;
    const s = slips[0]!;
    expect({ payer: s.payer, account: s.recipientAccount, amount: s.amount.replace('.', ','), payerId: s.payerId, code: s.revenueCode, municipality: s.municipality, budgetOrg: s.budgetOrg, reference: s.reference })
      .toEqual({ payer: old['uplatilacName'], account: old['racunPrimaoca'], amount: old['iznos'], payerId: old['identifikacioniBroj'], code: old['vrstaPrihoda'], municipality: old['opcina'], budgetOrg: old['budzetskaOrganizacija'], reference: old['pozivNaBroj'] });
    expect(s.purpose).toBe('Uplata doprinosa za oktobar 2026');
  });
  it('contributions of a split month: separate slips for 712199 and 712129 (business 02.6)', () => {
    expect(service.buildSlips(sp, split, account, config.asOf('2026-06-01')).map((s) => [s.revenueCode, s.amount])).toEqual([['712199', '169.92'], ['712129', '86.91']]);
  });
  it('income tax: code 713111, purpose of the previous app ("Porez za oktobar 2026")', () => {
    const [s] = service.buildSlips(sp, incomeTax, account, cfg);
    expect(s).toMatchObject({ revenueCode: oracle.taxSlip['vrstaPrihoda'], amount: '60.00', purpose: 'Porez za oktobar 2026', payer: oracle.taxSlip['uplatilacName'] });
    expect(service.buildSlips(sp, { ...incomeTax, amount: '0.00' } as TaxDetail, account, cfg)).toEqual([]);
  });
  it('text golden of both slips', () => {
    const slips: Slip[] = [...service.buildSlips(sp, primary, account, cfg), ...service.buildSlips(sp, incomeTax, account, cfg)];
    expect(slips.map((s) => s.title)).toEqual(['Uplata doprinosa', 'Uplata poreza']);
    golden('official_slips_2026-10.json', slips);
  });
});

describe('real PDFs', () => {
  const forms = new OfficialLayoutForms();
  const pages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;
  it('1002 has two landscape pages, 1007 one page, two slips share a page', async () => {
    const p1002 = await forms.renderPdf(forms.build1002(service.data1002(sp, primary, 'O', TODAY)).model);
    expect(p1002.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(p1002)).toBe(2);
    const p1007 = await forms.renderPdf(forms.build1007(service.data1007(sp, incomeTax, 'O')).model);
    expect(pages(p1007)).toBe(1);
    const slips = [...service.buildSlips(sp, primary, '5670000000000000', config.asOf('2026-10-01')), ...service.buildSlips(sp, incomeTax, '5670000000000000', config.asOf('2026-10-01'))];
    expect(pages(await forms.renderSlips(slips))).toBe(1);
    expect(pages(await forms.renderSlips([...slips, ...slips, ...slips]))).toBe(3);
  });
  it('the own layout refuses an official model and vice versa', async () => {
    const official = forms.build1002(service.data1002(sp, primary, 'O', TODAY)).model;
    expect(() => new OwnLayoutForms().renderPdf(official)).toThrow();
    await expect(forms.renderPdf(new OwnLayoutForms().build1002(service.data1002(sp, primary, 'O', TODAY)).model)).rejects.toThrow();
  });
});
