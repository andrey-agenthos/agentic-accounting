import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, FORM_OF_KIND, type FormFile, type FormRow, type ListInput, type ListOutput, type TaxDetail } from '@sp/contracts';
import { and, desc, eq, schema, type Tx } from '@sp/db';
import { addMoney, buildSlip, monthEnd, monthStart, weekdaysBetween, daysInMonth, SlipAccountMissingError, type ConfigReader, type Slip } from '@sp/domain';
import type { z } from 'zod';
import type { FormDownloadInputSchema } from '@sp/contracts';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { asAppError, RsConfig } from '../config/rs-config';
import { OFFICIAL_FORMS, type Dl6Row, type Form1002Data, type Form1007Data, type OfficialFormsPort } from '../forms/ports';
import { TaxesRepository } from '../repository/taxes.repository';
import { TaxesService, type TaxContext } from './taxes.service';

type SpRow = typeof schema.sp.$inferSelect;
const digits = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '');

/** The 3-digit municipality code, taken from the SP's municipality text ("014", "014 Banja Luka"). No code is guessed. */
export const municipalityCode = (v: string | null): string | null => /(?:^|\D)(\d{3})(?:\D|$)/.exec(v ?? '')?.[1] ?? null;

/** The municipality name for box 7 of the form: the text after the code ("014 Banja Luka"), else the city. */
export const municipalityName = (v: string | null, city: string | null): string => (v ?? '').replace(/\d{3}/, '').replace(/^[\s,.-]+/, '').trim() || (city ?? '');

/** Fields of the SP that the forms need; a download is blocked and lists them (business 10.4). */
export function missingFormFields(sp: SpRow): string[] {
  const out: string[] = [];
  if (!digits(sp.jib) && !digits(sp.jmbg)) out.push('jib');
  if (!digits(sp.jmbg)) out.push('jmbg');
  if (!sp.address) out.push('address');
  if (!sp.city) out.push('city');
  if (!municipalityCode(sp.municipality)) out.push('municipality');
  if (!sp.contactEmail) out.push('contact_email');
  if (!sp.ownerName) out.push('owner_name');
  return out;
}

@Injectable()
export class FormsService {
  constructor(
    @Inject(TaxesRepository) private readonly repo: TaxesRepository,
    @Inject(TaxesService) private readonly taxes: TaxesService,
    @Inject(RsConfig) private readonly config: RsConfig,
    @Inject(OFFICIAL_FORMS) private readonly forms: OfficialFormsPort,
  ) {}

  async list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<FormRow>> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    const missing = missingFormFields(sp);
    const page = await this.repo.forms(ctx.tx, spId, input, this.taxes.clockNow());
    return { ...page, items: page.items.map((r) => ({ ...r, missing })) };
  }

  async download(ctx: ScopedContext, spId: string, input: z.output<typeof FormDownloadInputSchema>): Promise<FormFile> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    const ob = await this.taxes.get(ctx, spId, input.obligation_id);
    const missing = missingFormFields(sp);
    if (missing.length > 0) throw new AppError('FORM_DATA_MISSING', { fields: missing });
    const form = FORM_OF_KIND[ob.kind];
    const sourceHash = await this.repo.sourceHash(ctx.tx, ob.id);
    if (input.return_type === 'I') {
      // The amended return is only for an obligation that changed after an XML went out (business 10.4).
      const last = await this.lastXmlHash(ctx.tx, ob.id);
      if (!last || last === sourceHash) throw new AppError('INVALID_STATE');
    }
    let built: { xml: string; model: ReturnType<OfficialFormsPort['build1002']>['model'] };
    try {
      built = form === '1002' ? this.forms.build1002(this.data1002(sp, ob, input.return_type, this.taxes.clockNow().today)) : this.forms.build1007(this.data1007(sp, ob, input.return_type));
    } catch (e) {
      throw asAppError(e);
    }
    const bytes = input.format === 'XML' ? Buffer.from(built.xml, 'utf8') : await this.forms.renderPdf(built.model);
    const id = digits(sp.jib) || digits(sp.jmbg);
    const filename = `${form}_${id}_${ob.period_year}-${String(ob.period_month).padStart(2, '0')}${input.return_type === 'I' ? '_I' : ''}.${input.format === 'XML' ? 'xml' : 'pdf'}`;
    await ctx.tx.insert(schema.generatedDocument).values({
      firmId: ctx.firmId, spId, obligationId: ob.id, form, format: input.format, returnType: input.return_type,
      contentHash: createHash('sha256').update(bytes).digest('hex'), sourceHash, createdBy: ctx.actor.id, updatedBy: ctx.actor.id,
    });
    await recordAudit(ctx.tx, ctx, { action: 'form.downloaded', entity: 'tax_obligation', entityId: ob.id, spId, after: { form, format: input.format, return_type: input.return_type } });
    return { filename, content_type: input.format === 'XML' ? 'application/xml' : 'application/pdf', data_base64: bytes.toString('base64'), return_type: input.return_type };
  }

  /** The slips of one obligation as one PDF (business 10.3): per revenue code one slip. Never without a treasury account (AC-10.4). */
  async slips(ctx: ScopedContext, spId: string, obligationId: string): Promise<FormFile> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) throw new AppError('NOT_FOUND');
    const ob = await this.taxes.get(ctx, spId, obligationId);
    const missing = missingFormFields(sp);
    const account = await this.repo.treasuryAccount(ctx.tx, spId);
    if ((account ?? '').replace(/\D/g, '').length !== 16) missing.push('treasury_account');
    if (missing.length > 0) throw new AppError('FORM_DATA_MISSING', { fields: missing });
    const cfg = this.cfg(monthStart(ob.period_year, ob.period_month));
    let slips: Slip[];
    try {
      slips = this.buildSlips(sp, ob, account!, cfg);
    } catch (e) {
      throw e instanceof SlipAccountMissingError ? new AppError('FORM_DATA_MISSING', { fields: ['treasury_account'] }) : asAppError(e);
    }
    if (slips.length === 0) throw new AppError('INVALID_STATE');
    const bytes = await this.forms.renderSlips(slips);
    const id = digits(sp.jib) || digits(sp.jmbg);
    await recordAudit(ctx.tx, ctx, { action: 'slips.downloaded', entity: 'tax_obligation', entityId: ob.id, spId, after: { slips: slips.length } });
    return { filename: `uplatnice_${id}_${ob.period_year}-${String(ob.period_month).padStart(2, '0')}.pdf`, content_type: 'application/pdf', data_base64: bytes.toString('base64'), return_type: 'O' };
  }

  /**
   * Every slip of a month in one PDF, for the obligations email (business 8.3, `Uplatnice_{SP}_{YYYY-MM}.pdf`):
   * contributions and income tax of that month that are still open. `missing` lists the SP data the slips need, so the
   * caller can say why there is no attachment instead of sending an incomplete slip; `undefined` when nothing is owed.
   */
  async slipsForMonth(ctx: TaxContext, spId: string, year: number, month: number): Promise<{ bytes: Buffer; count: number } | { missing: string[] } | undefined> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) return undefined;
    const open: TaxDetail[] = [];
    for (const kind of ['CONTRIBUTIONS', 'INCOME_TAX'] as const) {
      const found = await this.taxes.findForPeriod(ctx, spId, kind, year, month);
      if (found && Number(found.remaining) > 0) open.push(await this.taxes.get(ctx, spId, found.id));
    }
    if (open.length === 0) return undefined;
    const missing = missingFormFields(sp);
    const account = await this.repo.treasuryAccount(ctx.tx, spId);
    if ((account ?? '').replace(/\D/g, '').length !== 16) missing.push('treasury_account');
    if (missing.length > 0) return { missing };
    const cfg = this.cfg(monthStart(year, month));
    let slips: Slip[];
    try {
      slips = open.flatMap((ob) => this.buildSlips(sp, ob, account!, cfg));
    } catch (e) {
      if (e instanceof SlipAccountMissingError) return { missing: ['treasury_account'] };
      throw e;
    }
    if (slips.length === 0) return undefined;
    return { bytes: await this.forms.renderSlips(slips), count: slips.length };
  }

  /** Business 02.6.2: one slip per revenue code for contributions (PRIMARY and other activity differ), one for income tax. */
  buildSlips(sp: SpRow, ob: TaxDetail, treasuryAccount: string, cfg: ConfigReader): Slip[] {
    const common = {
      payerName: sp.name, payerStreet: sp.address ?? '', payerPhone: sp.phone ?? '', recipientAccount: treasuryAccount,
      payerId: digits(sp.jib) || digits(sp.jmbg), municipality: municipalityCode(sp.municipality)!,
      periodFrom: monthStart(ob.period_year, ob.period_month), periodTo: monthEnd(ob.period_year, ob.period_month),
      periodYear: ob.period_year, periodMonth: ob.period_month, paymentDate: null,
      config: {
        recipientName: cfg.get<string>('rs.slip.recipient_name'), budgetOrg: cfg.get<string>('rs.slip.budget_org'), reference: cfg.get<string>('rs.slip.reference'),
        purposeContributions: cfg.get<string>('rs.slip.purpose.contributions'), purposeIncomeTax: cfg.get<string>('rs.slip.purpose.income_tax'),
      },
    } as const;
    if (ob.breakdown.kind === 'CONTRIBUTIONS') {
      return this.dl6(sp, ob, cfg).liabilities.filter((l) => Number(l.amount) > 0).map((l) => buildSlip({ ...common, kind: 'CONTRIBUTIONS', amount: l.amount, revenueCode: l.revenueCode }));
    }
    if (Number(ob.amount) <= 0) return [];
    return [buildSlip({ ...common, kind: 'INCOME_TAX', amount: ob.amount, revenueCode: cfg.get<string>('rs.revenue_code.income_tax') })];
  }

  private async lastXmlHash(tx: Tx, obligationId: string): Promise<string | undefined> {
    const [row] = await tx.select({ h: schema.generatedDocument.sourceHash }).from(schema.generatedDocument)
      .where(and(eq(schema.generatedDocument.obligationId, obligationId), eq(schema.generatedDocument.format, 'XML'))).orderBy(desc(schema.generatedDocument.createdAt)).limit(1);
    return row?.h;
  }

  private cfg(date: string): ConfigReader {
    return this.config.asOf(date);
  }

  /** Business 10.1: one DL6 row per segment; hours = the config value for a full month, else weekdays x 8. */
  private dl6(sp: SpRow, ob: TaxDetail, cfg: ConfigReader) {
    if (ob.breakdown.kind !== 'CONTRIBUTIONS') throw new AppError('INVALID_STATE');
    const municipality = municipalityCode(sp.municipality)!;
    const jmbg = digits(sp.jmbg);
    const dim = daysInMonth(ob.period_year, ob.period_month);
    const rows: Dl6Row[] = ob.breakdown.segments
      .filter((s) => s.lines.length > 0)
      .map((s) => {
        const by = (code: string) => s.lines.find((l) => l.code === code)?.amount ?? '0.00';
        const activity = s.activity === 'ADDITIONAL_EMPLOYED' ? 'ADDITIONAL' : s.activity;
        return {
          name: sp.ownerName, jmbg, municipality, from: s.from, to: s.to,
          hours: s.days === dim ? cfg.get<number>('rs.forms.1002.hours_full_month') : weekdaysBetween(s.from, s.to) * 8,
          base: s.base, pio: by('PIO'), zo: by('ZO'), dz: by('DZ'), zn: by('ZZ'), total: s.total, typeCode: cfg.get<string>(`rs.forms.1002.dl6_type.${activity}`), activity,
        };
      });
    if (rows.length === 0) throw new AppError('INVALID_STATE');
    const code = (r: Dl6Row) => cfg.get<string>(r.activity === 'PRIMARY' ? 'rs.revenue_code.contributions.PRIMARY' : 'rs.revenue_code.contributions.OTHER');
    const byCode = new Map<string, string>();
    for (const r of rows) byCode.set(code(r), addMoney(byCode.get(code(r)) ?? '0.00', r.total));
    const main = [...rows].sort((a, b) => Number(b.base) - Number(a.base))[0]!;
    return { municipality, jmbg, rows, main, liabilities: [...byCode].map(([revenueCode, amount]) => ({ revenueCode, amount })) };
  }

  /** `today` is box 10 of the form, the day it is filed. */
  data1002(sp: SpRow, ob: TaxDetail, returnType: 'O' | 'I', today: string): Form1002Data {
    const cfg = this.cfg(monthStart(ob.period_year, ob.period_month));
    const { municipality, jmbg, rows, main, liabilities } = this.dl6(sp, ob, cfg);
    return {
      returnType, payerJib: digits(sp.jib) || jmbg, submitterJib: jmbg || digits(sp.jib), name: sp.name, address: `${sp.address}, ${sp.city}`,
      phone: sp.phone ?? '', email: sp.contactEmail ?? '', municipality, municipalityName: municipalityName(sp.municipality, sp.city), from: rows[0]!.from, to: rows[rows.length - 1]!.to,
      submissionDate: today, activity: main.activity, rows, liabilities,
      xml: {
        vrstaPrijave: cfg.get<string>('rs.forms.1002.xml.vrsta_prijave'), namjena: cfg.get<string>('rs.forms.1002.xml.namjena_prijave'),
        isplata: cfg.get<string>('rs.forms.1002.xml.isplata_primanja'), nacin: cfg.get<Record<string, string>>('rs.forms.1002.xml.nacin_obavljanja')[main.activity]!,
      },
    };
  }

  /** Business 10.2: income of the month, the stored tax, control tax 0. The first month starts on the registration day. */
  data1007(sp: SpRow, ob: TaxDetail, returnType: 'O' | 'I'): Form1007Data {
    if (ob.breakdown.kind !== 'INCOME_TAX') throw new AppError('INVALID_STATE');
    const cfg = this.cfg(monthStart(ob.period_year, ob.period_month));
    const start = monthStart(ob.period_year, ob.period_month);
    const from = sp.registrationDate && sp.registrationDate > start && sp.registrationDate <= monthEnd(ob.period_year, ob.period_month) ? sp.registrationDate : start;
    return {
      returnType, jibOrJmb: digits(sp.jib) || digits(sp.jmbg), name: sp.name, address: `${sp.address}, ${sp.city}`, municipality: municipalityCode(sp.municipality)!,
      phone: sp.phone ?? '', email: sp.contactEmail ?? '', from, to: monthEnd(ob.period_year, ob.period_month),
      income: ob.breakdown.income, tax: ob.amount, controlTax: '0.00', due: ob.amount, baseReportBarcode: '', xml: { vrstaPrijave: cfg.get<string>('rs.forms.1007.xml.vrsta_prijave') },
    };
  }
}
