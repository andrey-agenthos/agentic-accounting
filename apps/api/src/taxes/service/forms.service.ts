import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, FORM_OF_KIND, type FormFile, type FormsMonthZipOutput, type FormRow, type ListInput, type ListOutput, type TaxDetail } from '@sp/contracts';
import { and, desc, eq, inArray, schema, sql, type Tx } from '@sp/db';
import { addMoney, buildSlip, monthEnd, monthStart, weekdaysBetween, daysInMonth, SLIP_TITLE, SlipAccountMissingError, vatPayment, type ConfigReader, type Slip } from '@sp/domain';
import type { z } from 'zod';
import type { FormDownloadInputSchema } from '@sp/contracts';
import { recordAudit } from '../../platform/audit';
import { zip, type ZipEntry } from '../forms/zip';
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

/** A file-system safe, ASCII name: diacritics folded (đ is dj), anything else becomes an underscore. */
export const asciiName = (v: string): string => v.replace(/[đĐ]/g, (c) => (c === 'đ' ? 'dj' : 'Dj')).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'sp';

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
   * The tax files of a month for the obligations email (business 8.3), for the contributions and income tax of that
   * month that are still open: every slip in one PDF, and per obligation its form (1002 for contributions, 1007 for
   * income tax) as a PDF, plus the XML when `xml` is set. The forms are for the SP's information: nothing is recorded as
   * a generated document, so an amended return (10.4) still keys off what the firm itself downloaded and filed.
   * `missing` lists the SP data a file needs: the forms go without the slips when only the treasury account is missing.
   */
  async emailFilesForMonth(ctx: TaxContext, spId: string, year: number, month: number, opts: { xml: boolean }): Promise<{ slips?: Buffer; forms: { form: '1002' | '1007'; format: 'PDF' | 'XML'; bytes: Buffer }[]; missing: string[] }> {
    const sp = await this.repo.sp(ctx.tx, spId);
    if (!sp) return { forms: [], missing: [] };
    const tax = await this.taxFilesForMonth(ctx, sp, year, month, opts);
    // The month's PDV slip (business 26.5.1) joins the same PDF; without the UIO account it stays out and is listed.
    const vat = await this.vatSlip(ctx.tx, sp, year, month);
    const slips = [...tax.slips, ...(vat.slip ? [vat.slip] : [])];
    return {
      ...(slips.length > 0 ? { slips: await this.forms.renderSlips(slips) } : {}),
      forms: tax.forms, missing: [...new Set([...tax.missing, ...vat.missing])],
    };
  }

  /**
   * The open PDV of the month as a slip, from `bih.pdv.slip.*` (business 26.5.1). `missing` names what keeps the slip
   * from being made: the UIO account and revenue code until they are configured (Q-BK-09), or the SP's PDV number.
   */
  async vatSlip(tx: Tx, sp: SpRow, year: number, month: number): Promise<{ slip: Slip | null; missing: string[] }> {
    const period = `${year}-${String(month).padStart(2, '0')}`;
    const [row] = (await tx.execute(sql`
      SELECT (amount - paid_amount)::numeric(14,2)::text AS amount FROM obligation
      WHERE sp_id = ${sp.id} AND kind = 'VAT' AND period = ${period} AND status IN ('OPEN','PAID_PARTLY') AND amount - paid_amount > 0`)).rows as { amount: string }[];
    if (!row) return { slip: null, missing: [] };
    const r = vatPayment(this.cfg(monthStart(year, month)), { year, month, amount: row.amount, pdvNumber: sp.pdvNumber });
    if (!r.payment) return { slip: null, missing: r.missing };
    const p = r.payment;
    return {
      slip: {
        kind: 'VAT', title: SLIP_TITLE.VAT, payer: [sp.name, sp.address ?? '', sp.phone ?? ''].filter(Boolean).join(', '), purpose: p.purpose,
        recipient: p.recipient, recipientAccount: p.account, amount: p.amount, payerId: (sp.pdvNumber ?? '').replace(/\D/g, '') || digits(sp.jib),
        revenueCode: p.revenueCode, municipality: municipalityCode(sp.municipality) ?? '', budgetOrg: '', reference: p.reference,
        periodFrom: monthStart(year, month), periodTo: monthEnd(year, month), paymentDate: null,
      },
      missing: [],
    };
  }

  private async taxFilesForMonth(ctx: TaxContext, sp: SpRow, year: number, month: number, opts: { xml: boolean }): Promise<{ slips: Slip[]; forms: { form: '1002' | '1007'; format: 'PDF' | 'XML'; bytes: Buffer }[]; missing: string[] }> {
    const spId = sp.id;
    const open: TaxDetail[] = [];
    for (const kind of ['CONTRIBUTIONS', 'INCOME_TAX'] as const) {
      const found = await this.taxes.findForPeriod(ctx, spId, kind, year, month);
      if (found && Number(found.remaining) > 0) open.push(await this.taxes.get(ctx, spId, found.id));
    }
    if (open.length === 0) return { slips: [], forms: [], missing: [] };
    const missing = missingFormFields(sp);
    if (missing.length > 0) return { slips: [], forms: [], missing: [...missing, ...(await this.treasuryMissing(ctx.tx, spId))] };

    const forms: { form: '1002' | '1007'; format: 'PDF' | 'XML'; bytes: Buffer }[] = [];
    const today = this.taxes.clockNow().today;
    for (const ob of open) {
      const form = FORM_OF_KIND[ob.kind] as '1002' | '1007';
      // A bigger SP's akontacija has no 1007 return (business 26.4); it still gets its payment slip below.
      if (form === '1007' && ob.breakdown.kind !== 'INCOME_TAX') continue;
      const built = form === '1002' ? this.forms.build1002(this.data1002(sp, ob, 'O', today)) : this.forms.build1007(this.data1007(sp, ob, 'O'));
      forms.push({ form, format: 'PDF', bytes: await this.forms.renderPdf(built.model) });
      if (opts.xml && form === '1002') forms.push({ form, format: 'XML', bytes: Buffer.from(built.xml, 'utf8') });
    }

    const noAccount = await this.treasuryMissing(ctx.tx, spId);
    if (noAccount.length > 0) return { slips: [], forms, missing: noAccount };
    const account = (await this.repo.treasuryAccount(ctx.tx, spId))!;
    try {
      return { slips: open.flatMap((ob) => this.buildSlips(sp, ob, account, this.cfg(monthStart(year, month)))), forms, missing: [] };
    } catch (e) {
      if (e instanceof SlipAccountMissingError) return { slips: [], forms, missing: ['treasury_account'] };
      throw e;
    }
  }

  /**
   * The month's files of several entrepreneurs in one archive (business 6.2 bulk). An ACCOUNTANT gets only assigned
   * entrepreneurs; one without anything open, without access or with missing data is skipped, never failing the rest.
   */
  async monthZip(ctx: ScopedContext, input: { month: string; sp_ids: string[]; xml: boolean }): Promise<FormsMonthZipOutput> {
    const [year, month] = input.month.split('-').map(Number) as [number, number];
    const assigned = ctx.role === 'ACCOUNTANT' ? ((await ctx.tx.execute(sql`SELECT sp_id FROM sp_assignment WHERE user_id = ${ctx.user.id}`)).rows as { sp_id: string }[]).map((r) => r.sp_id) : null;
    const wanted = assigned ? input.sp_ids.filter((id) => assigned.includes(id)) : input.sp_ids;
    const sps = wanted.length > 0 ? await ctx.tx.select().from(schema.sp).where(and(eq(schema.sp.firmId, ctx.firmId), inArray(schema.sp.id, wanted))) : [];
    const entries: ZipEntry[] = [];
    const used = new Set<string>();
    let included = 0;
    for (const sp of sps) {
      const files = await this.emailFilesForMonth(ctx, sp.id, year, month, { xml: input.xml });
      if (!files.slips && files.forms.length === 0) continue;
      const base = asciiName(sp.name);
      let dir = base;
      for (let n = 2; used.has(dir); n++) dir = `${base}_${n}`;
      used.add(dir);
      if (files.slips) entries.push({ name: `${dir}/Uplatnice_${base}_${input.month}.pdf`, bytes: files.slips });
      for (const f of files.forms) entries.push({ name: `${dir}/Obrazac_${f.form}_${input.month}.${f.format.toLowerCase()}`, bytes: f.bytes });
      included++;
    }
    if (included === 0) throw new AppError('INVALID_STATE');
    await recordAudit(ctx.tx, ctx, { action: 'form.downloaded', entity: 'firm', entityId: ctx.firmId, after: { month: input.month, bulk: true, included, requested: input.sp_ids.length, xml: input.xml } });
    return {
      filename: `Obrasci_${input.month}.zip`, content_type: 'application/zip', data_base64: zip(entries).toString('base64'),
      included, skipped: input.sp_ids.length - included,
    };
  }

  private async treasuryMissing(tx: Tx, spId: string): Promise<string[]> {
    const account = await this.repo.treasuryAccount(tx, spId);
    return (account ?? '').replace(/\D/g, '').length === 16 ? [] : ['treasury_account'];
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
