import { Inject, Injectable } from '@nestjs/common';
import { AppError, type CalculateInput, type PdvStatus, type TaxRegime, type CalculateOutput, type CalculatorConfig } from '@sp/contracts';
import { sql, type ConfigReader, type Tx } from '@sp/db';
import {
  bracketsCalculator, compareCalculator, contributionsCalculator, depreciationCalculator, limitCalculator, netCalculator, profitTaxCalculator,
  vatAmountCalculator, vatMonthCalculator, vatThresholdCalculator,
} from '@sp/domain';
import { CONFIG } from '../config/config.module';
import { sarajevoToday } from '../config/today';
import type { ScopedContext } from '../platform/operations';
import { calculatorConfig, mapConfigError, rsRulesAsOf } from './rules';

/** Collected income this year in BAM. EUR counts at the peg; USD needs the bank rate and is skipped (business 2.8). */
const EUR_PEG = '1.95583';

@Injectable()
export class CalculatorsService {
  constructor(@Inject(CONFIG) private readonly config: ConfigReader) {}

  getConfig(today: string = sarajevoToday()): CalculatorConfig {
    try {
      return calculatorConfig(this.config, today);
    } catch (err) {
      return mapConfigError(err);
    }
  }

  calculate(input: CalculateInput, today: string = sarajevoToday()): CalculateOutput {
    try {
      const rules = rsRulesAsOf(this.config, today);
      switch (input.kind) {
        case 'limit':
          return { kind: 'limit', ...limitCalculator({ collected: input.collected, planned: input.planned }, rules) };
        case 'contributions':
          return { kind: 'contributions', ...contributionsCalculator({ activity: input.activity, months: input.months, year: input.year }, rules) };
        case 'net':
          return { kind: 'net', ...netCalculator(input, rules) };
        case 'brackets':
          return { kind: 'brackets', ...bracketsCalculator({ income: input.income }, rules) };
        case 'compare':
          return { kind: 'compare', ...compareCalculator(input, rules) };
        case 'profit_tax':
          return { kind: 'profit_tax', ...profitTaxCalculator(input, rules) };
        case 'vat_amount':
          return { kind: 'vat_amount', ...vatAmountCalculator(input, rules) };
        case 'vat_month':
          return { kind: 'vat_month', ...vatMonthCalculator(input) };
        case 'vat_threshold':
          return { kind: 'vat_threshold', ...vatThresholdCalculator(input, rules) };
        case 'depreciation':
          return { kind: 'depreciation', ...depreciationCalculator(input, rules) };
      }
    } catch (err) {
      return mapConfigError(err);
    }
  }

  /** Prefill for an SP: activity type, category, PDV status and the income collected this year. */
  async spContext(ctx: ScopedContext, spId: string, today: string = sarajevoToday()) {
    const year = Number(today.slice(0, 4));
    const r = await ctx.tx.execute(sql`SELECT activity_type, tax_regime, pdv_status FROM sp WHERE id = ${spId}`);
    if (!r.rows[0]) throw new AppError('NOT_FOUND');
    const row = r.rows[0] as { activity_type: string | null; tax_regime: TaxRegime; pdv_status: PdvStatus };
    return {
      activity_type: (row.activity_type as 'PRIMARY' | 'SUPPLEMENTARY' | 'ADDITIONAL' | null) ?? null,
      tax_regime: row.tax_regime,
      pdv_status: row.pdv_status,
      year,
      ytd_collected: await this.collectedThisYear(ctx.tx, spId, year),
    };
  }

  /** Paid invoices of the year (the income book replaces this source when it is merged: business 13). */
  private async collectedThisYear(tx: Tx, spId: string, year: number): Promise<string> {
    const r = await tx.execute(sql`
      SELECT coalesce(sum(CASE i.currency WHEN 'BAM' THEN p.amount WHEN 'EUR' THEN round(p.amount * ${EUR_PEG}::numeric, 2) ELSE 0 END), 0)::numeric(14,2) AS total
      FROM invoice_payment p JOIN invoice i ON i.id = p.invoice_id
      WHERE p.sp_id = ${spId} AND p.paid_on >= ${`${year}-01-01`}::date AND p.paid_on <= ${`${year}-12-31`}::date`);
    return String((r.rows[0] as { total: string }).total);
  }
}
