import { Inject, Injectable } from '@nestjs/common';
import { sql, type Tx } from '@sp/db';
import { TaxesService } from '../taxes/service/taxes.service';
import { DEFAULT_OBLIGATION_SETTINGS, type ObligationSettings, type ObligationSettingsProvider, type TaxCalculator, type TaxFigures } from './ports';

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
