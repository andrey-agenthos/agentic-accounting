import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { TaxDetail } from '@sp/contracts';
import { buildSegments, calcContributions, readContributionRules } from '@sp/domain';
import { RsConfig } from '../config/rs-config';
import { FormsService, missingFormFields, municipalityCode } from '../service/forms.service';
import { OwnLayoutForms } from './own-layout';

/**
 * Golden files of our OWN layout (business Q-T-10: the official layouts and XSDs were not available). When the RS tax
 * authority's specification is obtained, an adapter for it replaces `OwnLayoutForms` and new goldens are added.
 * Set UPDATE_GOLDEN=1 to rewrite them after an intended change, then review the diff.
 */
const GOLDEN = fileURLToPath(new URL('./__golden__/', import.meta.url));
function golden(name: string, actual: string): void {
  const path = `${GOLDEN}${name}`;
  if (process.env['UPDATE_GOLDEN'] || !existsSync(path)) {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(path, actual);
  }
  expect(actual).toBe(readFileSync(path, 'utf8'));
}

const TODAY = '2026-12-07';
const config = new RsConfig();
const service = new FormsService(null as never, null as never, config, new OwnLayoutForms());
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

describe('form 1002', () => {
  const primary = contribution(2026, 10, [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'PRIMARY' }]);
  it('maps a PRIMARY month (AC-10.1)', () => {
    const { xml } = new OwnLayoutForms().build1002(service.data1002(sp, primary, 'O', TODAY));
    expect(xml).toContain('<VRSTA_PRIHODA>712199</VRSTA_PRIHODA>');
    expect(xml).toContain('<IZNOS_OBAVEZE>509.74</IZNOS_OBAVEZE>');
    expect(xml).toContain('<OSNOVICA_ZA_VI6>1644.30</OSNOVICA_ZA_VI6>');
    expect(xml).toContain('<TIP_POSEBNE_ISPLATE>46</TIP_POSEBNE_ISPLATE>');
    expect(xml).toContain('<RADNI_SATI>176</RADNI_SATI>');
    expect(xml).toContain('<SIFRA_OPSTINE>014</SIFRA_OPSTINE>');
  });
  it('matches the golden XML and model byte for byte (AC-10.2)', () => {
    const built = new OwnLayoutForms().build1002(service.data1002(sp, primary, 'O', TODAY));
    golden('1002_primary_2026-10.xml', built.xml);
    golden('1002_primary_2026-10.model.json', `${JSON.stringify(built.model, null, 2)}\n`);
  });
  it('a split month has one DL6 row per segment and two revenue codes', () => {
    const june = contribution(2026, 6, [
      { kind: 'ACTIVITY', on: '2020-01-01', activityType: 'PRIMARY' }, { kind: 'ACTIVITY', on: '2026-06-11', activityType: 'SUPPLEMENTARY' },
    ]);
    const data = service.data1002(sp, june, 'O', TODAY);
    expect(data.rows.map((r) => [r.from, r.to, r.hours, r.typeCode])).toEqual([['2026-06-01', '2026-06-10', 64, '046'], ['2026-06-11', '2026-06-30', 112, '058']]);
    expect(data.liabilities).toEqual([{ revenueCode: '712199', amount: '169.92' }, { revenueCode: '712129', amount: '86.91' }]);
    golden('1002_split_2026-06.xml', new OwnLayoutForms().build1002(data).xml);
  });
  it('amended returns carry TIP_PRIJAVE I', () => {
    expect(new OwnLayoutForms().build1002(service.data1002(sp, primary, 'I', TODAY)).xml).toContain('<TIP_PRIJAVE>I</TIP_PRIJAVE>');
  });
  it('escapes XML text', () => {
    const { xml } = new OwnLayoutForms().build1002({ ...service.data1002(sp, primary, 'O', TODAY), rows: service.data1002(sp, primary, 'O', TODAY).rows.map((r) => ({ ...r, name: 'A & B <c>' })) });
    expect(xml).toContain('A &amp; B &lt;c&gt;');
  });
});

describe('form 1007', () => {
  const ob = {
    id: '00000000-0000-4000-8000-000000000002', kind: 'INCOME_TAX', period_year: 2026, period_month: 10, amount: '60.00',
    breakdown: { kind: 'INCOME_TAX', income: '3000.00', ytd: '33000.00', prev_ytd: '30000.00', cum_ytd: '660.00', cum_prev: '600.00', bracket: { from: 30000, to: 50000, rate: 0.02 } },
  } as unknown as TaxDetail;
  it('matches the golden XML and model', () => {
    const built = new OwnLayoutForms().build1007(service.data1007(sp, ob, 'O'));
    golden('1007_2026-10.xml', built.xml);
    golden('1007_2026-10.model.json', `${JSON.stringify(built.model, null, 2)}\n`);
  });
  it('the first month starts on the registration day', () => {
    const first = service.data1007({ ...sp, registrationDate: '2026-10-15' }, ob, 'O');
    expect(first.from).toBe('2026-10-15');
    expect(first.to).toBe('2026-10-31');
  });
});

describe('pdf', () => {
  it('renders a real PDF with Bosnian letters', async () => {
    const forms = new OwnLayoutForms();
    const built = forms.build1002(service.data1002(sp, contribution(2026, 10, [{ kind: 'ACTIVITY', on: '2020-01-01', activityType: 'PRIMARY' }]), 'O', TODAY));
    const pdf = await forms.renderPdf(built.model);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});

describe('missing data', () => {
  it('lists the fields a download is blocked on (business 10.4)', () => {
    expect(missingFormFields({ ...sp, jib: null, jmbg: null, municipality: 'Banja Luka', contactEmail: null } as never)).toEqual(['jib', 'jmbg', 'municipality', 'contact_email']);
    expect(missingFormFields(sp as never)).toEqual([]);
    expect(municipalityCode('Banja Luka')).toBeNull();
    expect(municipalityCode('014')).toBe('014');
  });
});
