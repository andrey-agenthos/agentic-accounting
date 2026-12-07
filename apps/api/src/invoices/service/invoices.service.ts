import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, EUR_BAM_RATE, canPay, canSetStatus, isEditable,
  type InvoiceDetail, type InvoiceRow, type InvoiceType, type ListInput, type ListOutput,
} from '@sp/contracts';
import type { z } from 'zod';
import type { InvoiceCreateSchema, InvoicePaymentInputSchema, InvoiceStatusChangeSchema, InvoiceUpdateSchema } from '@sp/contracts';
import { addMoney, compareMoney, mulMoney, subMoney } from '@sp/domain';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { IncomeBookService } from '../../income-book/service/income-book.service';
import { InvoicesRepository, type InvoiceUpdate, type InvoiceWrite, type LineWrite } from '../repository/invoices.repository';

type Fields = z.infer<typeof InvoiceCreateSchema>;

/**
 * Seed numbering (business 17.2.2): invoices `{N}/{YYYY}` width 3, proformas `P-{N}/{YYYY}`. Becomes an SP setting
 * when the settings slice exists; until then every SP uses the seed patterns.
 */
const PREFIX: Record<InvoiceType, string> = { INVOICE: '', PROFORMA: 'P-' };
export const formatNumber = (type: InvoiceType, seq: number, year: number): string => `${PREFIX[type]}${String(seq).padStart(3, '0')}/${year}`;
/** A number in the seed pattern gives its counter; any other text is a legacy free-text number and has none. */
export function parseNumber(type: InvoiceType, number: string): { seq: number; year: number } | undefined {
  const m = new RegExp(`^${PREFIX[type]}(\\d+)/(\\d{4})$`).exec(number);
  return m ? { seq: Number(m[1]), year: Number(m[2]) } : undefined;
}

const blank = (v: string | undefined): string | null => (v && v.trim() !== '' ? v.trim() : null);
const yearOf = (isoDate: string): number => Number(isoDate.slice(0, 4));

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(InvoicesRepository) private readonly repo: InvoicesRepository,
    @Inject(IncomeBookService) private readonly incomeBook: IncomeBookService,
  ) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<InvoiceRow>> {
    return this.repo.list(ctx.tx, spId, input);
  }

  async get(ctx: ScopedContext, spId: string, id: string): Promise<InvoiceDetail> {
    const row = await this.repo.find(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  async create(ctx: ScopedContext, spId: string, input: Fields): Promise<InvoiceDetail> {
    const { values, lines } = await this.build(ctx, spId, input);
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const numbering = input.issue ? await this.withNumber(ctx, spId, values, input.number) : await this.suppliedNumber(ctx, spId, values, input.number);
    const id = await this.repo.insert(ctx.tx, scope, { ...values, ...numbering, status: input.issue ? 'ISSUED' : 'DRAFT' }, lines);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.created', entity: 'invoice', entityId: id, spId, after });
    return after;
  }

  async update(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof InvoiceUpdateSchema>): Promise<InvoiceDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (!isEditable(before.status, before.payments.length > 0)) throw new AppError('INVALID_STATE');
    if (input.type !== before.type && before.status !== 'DRAFT') throw new AppError('INVALID_STATE');
    const { values, lines } = await this.build(ctx, spId, input);
    let write: InvoiceWrite = values;
    const wanted = blank(input.number);
    if (before.status === 'DRAFT') {
      write = { ...write, ...(await this.suppliedNumber(ctx, spId, values, input.number, id)) };
    } else if (wanted && wanted !== before.number) {
      write = { ...write, ...(await this.suppliedNumber(ctx, spId, values, wanted, id)) };
    }
    // Otherwise the number is kept as it is: its year follows the original issue date, not an edited one.
    await this.write(ctx, spId, id, input.expected_version, write, lines);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.updated', entity: 'invoice', entityId: id, spId, before, after });
    return after;
  }

  async setStatus(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof InvoiceStatusChangeSchema>): Promise<InvoiceDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (!canSetStatus(before.status, input.status, before.payments.length > 0)) throw new AppError('INVALID_STATE');
    let values: InvoiceUpdate = { status: input.status, statusReason: null };
    if (input.status === 'ISSUED' && before.number === null) {
      values = { ...values, ...(await this.withNumber(ctx, spId, { type: before.type, issueDate: before.issued_at }, undefined)) };
    }
    if (input.status === 'SENT') values = { ...values, sentAt: new Date() };
    if (input.status === 'ISSUED' && before.status !== 'DRAFT') values = { ...values, sentAt: null };
    if (input.status === 'DECLINED' || input.status === 'CANCELLED') values = { ...values, statusReason: blank(input.reason) };
    await this.write(ctx, spId, id, input.expected_version, values);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.status_changed', entity: 'invoice', entityId: id, spId, before, after });
    return after;
  }

  async recordPayment(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof InvoicePaymentInputSchema>): Promise<InvoiceDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (!canPay(before.status, before.type)) throw new AppError('INVALID_STATE');
    const amount = input.amount ?? before.open_amount;
    if (compareMoney(amount, '0.00') <= 0 || compareMoney(amount, before.open_amount) > 0) {
      throw new AppError('VALIDATION_FAILED', undefined, { amount: 'invoice_form.err_price' });
    }
    const paid = addMoney(before.paid_amount, amount);
    const full = compareMoney(paid, before.amount) >= 0;
    const paymentId = await this.repo.insertPayment(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, input.paid_on, amount);
    await this.write(ctx, spId, id, input.expected_version, { status: full ? 'PAID' : 'PARTIALLY_PAID', paidAmount: paid, paidAt: full ? input.paid_on : null });
    if (input.add_to_book) await this.incomeBook.createFromPayment(ctx, spId, paymentId, { optional: true });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.payment_recorded', entity: 'invoice', entityId: id, spId, before, after });
    return after;
  }

  /** The only way back from PAID / PARTIALLY_PAID to open (business 17.1.2). Payments from a statement are undone there. */
  async deletePayment(ctx: ScopedContext, spId: string, id: string, paymentId: string): Promise<InvoiceDetail> {
    const before = await this.get(ctx, spId, id);
    const payment = before.payments.find((p) => p.id === paymentId);
    if (!payment) throw new AppError('NOT_FOUND');
    if (payment.source !== 'MANUAL') throw new AppError('INVALID_STATE');
    // The entry made from this payment goes with it (business 13.4); its number stays used.
    await this.incomeBook.stornoFor(ctx, spId, { invoicePaymentId: paymentId }, 'PAYMENT_DELETED');
    await this.repo.deletePayment(ctx.tx, id, paymentId);
    const paid = subMoney(before.paid_amount, payment.amount);
    const status = compareMoney(paid, '0.00') === 0 ? (before.sent_at ? 'SENT' : 'ISSUED') : 'PARTIALLY_PAID';
    await this.write(ctx, spId, id, before.version, { status, paidAmount: paid, paidAt: null });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.payment_deleted', entity: 'invoice', entityId: id, spId, before, after });
    return after;
  }

  /** Only a draft is deleted: issued numbers are never reused (business 17.2.2). */
  async delete(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const before = await this.get(ctx, spId, id);
    if (before.status !== 'DRAFT') throw new AppError('INVALID_STATE');
    await this.repo.remove(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.deleted', entity: 'invoice', entityId: id, spId, before });
  }

  /** Input to columns: customer defaults, line amounts rounded per line, total and the display-only BAM figure. */
  private async build(ctx: ScopedContext, spId: string, input: Fields | z.infer<typeof InvoiceUpdateSchema>): Promise<{ values: InvoiceWrite; lines: LineWrite[] }> {
    const customer = await this.repo.customer(ctx.tx, spId, input.customer_id);
    if (!customer) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'invoice_form.err_customer' });
    const lines: LineWrite[] = input.lines.map((l, k) => ({
      position: k + 1,
      description: l.description.trim(),
      quantity: l.quantity,
      unit: blank(l.unit),
      unitPrice: l.unit_price,
      amount: mulMoney(l.unit_price, l.quantity),
    }));
    const total = addMoney(...lines.map((l) => l.amount));
    const currency = input.currency ?? (customer.currency?.trim() as 'BAM' | 'EUR' | 'USD' | undefined) ?? 'BAM';
    return {
      lines,
      values: {
        type: input.type,
        customerId: input.customer_id,
        issueDate: input.issued_at,
        dueDate: input.due_at,
        currency,
        total,
        totalBam: currency === 'BAM' ? total : currency === 'EUR' ? mulMoney(total, EUR_BAM_RATE) : null,
        incomeColumn: input.income_column ?? (customer.incomeColumn as InvoiceWrite['incomeColumn'] | null) ?? 'services',
        language: input.language ?? (customer.language as 'ba' | 'en'),
        notes: blank(input.notes),
        fiscalReceiptNumber: blank(input.fiscal_receipt_number),
      },
    };
  }

  /** A hand-typed number (or none, for a draft): checked for uniqueness inside the series lock. */
  private async suppliedNumber(ctx: ScopedContext, spId: string, v: Pick<InvoiceWrite, 'type' | 'issueDate'>, number: string | undefined, excludeId?: string) {
    const wanted = blank(number);
    if (!wanted) return { number: null, numberYear: null, numberSeq: null };
    const parsed = parseNumber(v.type, wanted);
    const year = parsed?.year ?? yearOf(v.issueDate);
    await this.repo.lockSeries(ctx.tx, spId, v.type, year);
    if (await this.repo.numberTaken(ctx.tx, spId, v.type, year, wanted, excludeId)) {
      throw new AppError('INVOICE_NUMBER_TAKEN', { number: wanted }, { number: 'errors.INVOICE_NUMBER_TAKEN' });
    }
    return { number: wanted, numberYear: year, numberSeq: parsed?.seq ?? null };
  }

  /** Issuing: the next counter of the series, or the supplied number. Gaps are allowed; a counter is never reused. */
  private async withNumber(ctx: ScopedContext, spId: string, v: Pick<InvoiceWrite, 'type' | 'issueDate'>, number: string | undefined) {
    if (blank(number)) return this.suppliedNumber(ctx, spId, v, number);
    const year = yearOf(v.issueDate);
    await this.repo.lockSeries(ctx.tx, spId, v.type, year);
    const seq = (await this.repo.maxSeq(ctx.tx, spId, v.type, year)) + 1;
    return { number: formatNumber(v.type, seq, year), numberYear: year, numberSeq: seq };
  }

  private async write(ctx: ScopedContext, spId: string, id: string, expected: number, values: InvoiceUpdate, lines?: LineWrite[]): Promise<void> {
    const ok = await this.repo.update(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, expected, values, lines);
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
  }
}
