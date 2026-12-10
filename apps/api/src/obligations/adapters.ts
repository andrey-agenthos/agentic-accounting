import { Inject, Injectable } from '@nestjs/common';
import { sql, type Tx } from '@sp/db';
import { TaxesService } from '../taxes/service/taxes.service';
import { FormsService } from '../taxes/service/forms.service';
import { DEFAULT_OBLIGATION_SETTINGS, type ObligationAttachments, type ObligationAttachment, type ObligationSettings, type ObligationSettingsProvider, type TaxCalculator, type TaxFigures } from './ports';

/**
 * Real tax figures for the monthly run (business 15): syncs the SP's year in the taxes slice, then reads the month's
 * `tax_obligation` rows. The taxes slice owns the amounts (credits, freezing, config snapshot); this only reads them.
 */
@Injectable()
export class TaxesTaxCalculator implements TaxCalculator {
  constructor(@Inject(TaxesService) private readonly taxes: TaxesService) {}

  async calculate(tx: Tx, { spId, month }: { spId: string; month: string }): Promise<TaxFigures> {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const firm = (await tx.execute(sql`SELECT firm_id FROM sp WHERE id = ${spId}`)).rows[0] as { firm_id: string } | undefined;
    if (!firm) return { incomeTax: '0.00', contributions: '0.00' };
    await this.taxes.sync({ tx, firmId: firm.firm_id, actor: { type: 'system', id: null }, requestId: 'obligations-run' }, spId, y);
    const rows = (await tx.execute(sql`
      SELECT kind, amount::text AS amount FROM tax_obligation
      WHERE sp_id = ${spId} AND period_year = ${y} AND period_month = ${m}`)).rows as { kind: string; amount: string }[];
    const of = (kind: string) => rows.find((r) => r.kind === kind)?.amount ?? '0.00';
    return { incomeTax: of('INCOME_TAX'), contributions: of('CONTRIBUTIONS') };
  }
}

/** Firm settings (business 19): the fee due day comes from `firm_settings`; the email flags keep their defaults. */
export class FirmObligationSettings implements ObligationSettingsProvider {
  async forFirm(tx: Tx, firmId: string): Promise<ObligationSettings> {
    const r = (await tx.execute(sql`SELECT fee_due_day FROM firm_settings WHERE firm_id = ${firmId}`)).rows[0] as { fee_due_day: number } | undefined;
    return { ...DEFAULT_OBLIGATION_SETTINGS, ...(r ? { feeDueDay: r.fee_due_day } : {}) };
  }
}

/** `Uplatnice_{SP}_{YYYY-MM}.pdf` (business 8.3): the SP name without diacritics or spaces, so every mail client shows it. */
export const slipsFileName = (spName: string, month: string): string =>
  `Uplatnice_${spName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, (c) => (c === 'đ' ? 'dj' : 'Dj')).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${month}.pdf`;

/** The month's payment slips from the taxes slice, as the obligations email attachment. */
@Injectable()
export class TaxSlipAttachments implements ObligationAttachments {
  constructor(@Inject(FormsService) private readonly forms: FormsService) {}

  async forEmail(tx: Tx, i: { firmId: string; spId: string; spName: string; month: string }): Promise<{ files: ObligationAttachment[]; missing: string[] }> {
    const [y, m] = i.month.split('-').map(Number) as [number, number];
    const r = await this.forms.slipsForMonth({ tx, firmId: i.firmId, actor: { type: 'system', id: null }, requestId: 'obligations-email' }, i.spId, y, m);
    if (!r) return { files: [], missing: [] };
    if ('missing' in r) return { files: [], missing: r.missing };
    return { files: [{ filename: slipsFileName(i.spName, i.month), contentType: 'application/pdf', content: r.bytes }], missing: [] };
  }
}
