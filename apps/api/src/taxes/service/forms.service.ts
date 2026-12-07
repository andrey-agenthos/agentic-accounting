import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError, FORM_OF_KIND, type FormFile, type FormRow, type ListInput, type ListOutput, type TaxDetail } from '@sp/contracts';
import { and, desc, eq, schema, type Tx } from '@sp/db';
import { addMoney, monthEnd, monthStart, weekdaysBetween, daysInMonth, type ConfigReader } from '@sp/domain';
import type { z } from 'zod';
import type { FormDownloadInputSchema } from '@sp/contracts';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { asAppError, RsConfig } from '../config/rs-config';
import { OFFICIAL_FORMS, type Dl6Row, type Form1002Data, type Form1007Data, type OfficialFormsPort } from '../forms/ports';
import { TaxesRepository } from '../repository/taxes.repository';
import { TaxesService } from './taxes.service';

type SpRow = typeof schema.sp.$inferSelect;
const digits = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '');

/** The 3-digit municipality code, taken from the SP's municipality text ("014", "014 Banja Luka"). No code is guessed. */
export const municipalityCode = (v: string | null): string | null => /(?:^|\D)(\d{3})(?:\D|$)/.exec(v ?? '')?.[1] ?? null;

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
      built = form === '1002' ? this.forms.build1002(this.data1002(sp, ob, input.return_type)) : this.forms.build1007(this.data1007(sp, ob, input.return_type));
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

  private async lastXmlHash(tx: Tx, obligationId: string): Promise<string | undefined> {
    const [row] = await tx.select({ h: schema.generatedDocument.sourceHash }).from(schema.generatedDocument)
      .where(and(eq(schema.generatedDocument.obligationId, obligationId), eq(schema.generatedDocument.format, 'XML'))).orderBy(desc(schema.generatedDocument.createdAt)).limit(1);
    return row?.h;
  }

  private cfg(date: string): ConfigReader {
    return this.config.asOf(date);
  }

  /** Business 10.1: one DL6 row per segment; hours = the config value for a full month, else weekdays x 8. */
  data1002(sp: SpRow, ob: TaxDetail, returnType: 'O' | 'I'): Form1002Data {
    if (ob.breakdown.kind !== 'CONTRIBUTIONS') throw new AppError('INVALID_STATE');
    const cfg = this.cfg(monthStart(ob.period_year, ob.period_month));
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
    return {
      returnType, payerJib: digits(sp.jib) || jmbg, submitterJib: jmbg || digits(sp.jib), name: sp.name, address: `${sp.address}, ${sp.city}`,
      phone: sp.phone ?? '', email: sp.contactEmail ?? '', municipality, from: rows[0]!.from, to: rows[rows.length - 1]!.to, rows,
      liabilities: [...byCode].map(([revenueCode, amount]) => ({ revenueCode, amount })),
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
      income: ob.breakdown.income, tax: ob.amount, controlTax: '0.00', due: ob.amount, xml: { vrstaPrijave: cfg.get<string>('rs.forms.1007.xml.vrsta_prijave') },
    };
  }
}
