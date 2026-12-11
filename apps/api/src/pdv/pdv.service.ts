import { Inject, Injectable } from '@nestjs/common';
import { AppError, type ListInput, type ListOutput, type SupplierInvoiceFields, type SupplierInvoiceRow, type VatMonth, type VatYear } from '@sp/contracts';
import { addMoney, calcVatMonth, parseMoneyInput } from '@sp/domain';
import type { Tx } from '@sp/db';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { PdvRepository, type SupplierInvoiceWrite } from './pdv.repository';

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`;
/** Signed money as typed ("-12,5" → "-12.50"). */
const signed = (text: string): string => {
  const neg = text.trim().startsWith('-');
  const v = parseMoneyInput(text.trim().replace(/^-/, '')) ?? '0.00';
  return neg && Number(v) !== 0 ? `-${v}` : v;
};

/**
 * PDV of an SP (business 26.5.5): one month is output − input + correction − credit carried in; a negative result is
 * carried to the next month. The chain starts with the first month the SP is in PDV, so any year can be asked for.
 */
@Injectable()
export class PdvService {
  constructor(@Inject(PdvRepository) private readonly repo: PdvRepository) {}

  async year(tx: Tx, spId: string, year: number): Promise<VatYear> {
    const periods = await this.repo.pdvPeriods(tx, spId);
    const inPdv = (y: number, m: number) => periods.some((p) => p.from <= lastDay(y, m) && (p.to === null || p.to >= `${y}-${pad(m)}-01`));
    const first = periods[0] ? Number(periods[0].from.slice(0, 4)) : year;
    let credit = '0.00';
    let months: VatMonth[] = [];
    for (let y = Math.min(first, year); y <= year; y++) {
      const fig = await this.repo.monthFigures(tx, spId, y);
      months = [];
      for (let m = 1; m <= 12; m++) {
        const on = inPdv(y, m);
        const output = on ? (fig.output.get(m)?.amount ?? '0.00') : '0.00';
        const input = on ? (fig.input.get(m)?.amount ?? '0.00') : '0.00';
        const adj = on ? fig.adjustments.get(m) : undefined;
        const r = calcVatMonth({ output, input, adjustment: adj?.amount ?? '0.00', creditIn: credit });
        months.push({
          period: `${y}-${pad(m)}`, in_pdv: on, output, input, adjustment: adj?.amount ?? '0.00', adjustment_reason: adj?.reason ?? null,
          credit_in: credit, net: r.net, due: r.due, credit_out: r.creditOut,
          invoices: on ? (fig.output.get(m)?.count ?? 0) : 0, supplier_invoices: on ? (fig.input.get(m)?.count ?? 0) : 0,
        });
        credit = r.creditOut;
      }
    }
    return { year, months };
  }

  /** The PDV owed for `month` (YYYY-MM): the obligation amount of the monthly run. */
  async dueFor(tx: Tx, spId: string, month: string): Promise<string> {
    const y = await this.year(tx, spId, Number(month.slice(0, 4)));
    return y.months.find((m) => m.period === month)?.due ?? '0.00';
  }

  async setAdjustment(ctx: ScopedContext, spId: string, input: { period: string; amount: string; reason: string }): Promise<VatYear> {
    const amount = signed(input.amount);
    await this.repo.setAdjustment(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, input.period, amount, input.reason.trim());
    await recordAudit(ctx.tx, ctx, { action: 'vat_adjustment.set', entity: 'sp', entityId: spId, spId, after: { period: input.period, amount, reason: input.reason } });
    return this.year(ctx.tx, spId, Number(input.period.slice(0, 4)));
  }

  listSupplierInvoices(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<SupplierInvoiceRow>> {
    return this.repo.listSupplierInvoices(ctx.tx, spId, input);
  }

  async getSupplierInvoice(ctx: ScopedContext, spId: string, id: string): Promise<SupplierInvoiceRow> {
    return (await this.repo.supplierInvoice(ctx.tx, spId, id)) ?? Promise.reject(new AppError('NOT_FOUND'));
  }

  async createSupplierInvoice(ctx: ScopedContext, spId: string, input: SupplierInvoiceFields): Promise<SupplierInvoiceRow> {
    const id = await this.repo.insertSupplierInvoice(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, toWrite(input));
    const after = (await this.repo.supplierInvoice(ctx.tx, spId, id))!;
    await recordAudit(ctx.tx, ctx, { action: 'supplier_invoice.created', entity: 'supplier_invoice', entityId: id, spId, after });
    return after;
  }

  async updateSupplierInvoice(ctx: ScopedContext, spId: string, id: string, input: { fields: SupplierInvoiceFields; expected_version: number }): Promise<SupplierInvoiceRow> {
    const before = await this.repo.supplierInvoice(ctx.tx, spId, id);
    if (!before) throw new AppError('NOT_FOUND');
    if (!(await this.repo.updateSupplierInvoice(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, input.expected_version, toWrite(input.fields)))) {
      throw new AppError('VERSION_CONFLICT', { current: before });
    }
    const after = (await this.repo.supplierInvoice(ctx.tx, spId, id))!;
    await recordAudit(ctx.tx, ctx, { action: 'supplier_invoice.updated', entity: 'supplier_invoice', entityId: id, spId, before, after });
    return after;
  }

  async deleteSupplierInvoice(ctx: ScopedContext, spId: string, id: string): Promise<{ ok: true }> {
    const before = await this.repo.supplierInvoice(ctx.tx, spId, id);
    if (!before || !(await this.repo.deleteSupplierInvoice(ctx.tx, spId, id))) throw new AppError('NOT_FOUND');
    await recordAudit(ctx.tx, ctx, { action: 'supplier_invoice.deleted', entity: 'supplier_invoice', entityId: id, spId, before });
    return { ok: true };
  }
}

function toWrite(v: SupplierInvoiceFields): SupplierInvoiceWrite {
  const net = parseMoneyInput(v.net_amount) ?? '0.00';
  const vat = parseMoneyInput(v.vat_amount) ?? '0.00';
  const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : null);
  return {
    supplierName: v.supplier_name.trim(), supplierTaxId: blank(v.supplier_tax_id), number: v.number.trim(), invoiceDate: v.invoice_date, receivedDate: v.received_date,
    dueDate: blank(v.due_date), netAmount: net, vatAmount: vat, vatDeductible: v.vat_deductible, total: addMoney(net, vat), note: blank(v.note),
  };
}
