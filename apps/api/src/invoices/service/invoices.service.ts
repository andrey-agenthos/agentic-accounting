import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, CREDIT_NOTE_REASON, EUR_BAM_RATE, canConvert, canCredit, canPay, canSetStatus, isEditable,
  type InvoiceDetail, type InvoiceRow, type InvoiceType, type ListInput, type ListOutput,
} from '@sp/contracts';
import type { z } from 'zod';
import type {
  CreditNoteInputSchema, InvoiceConvertSchema, InvoiceCreateSchema, InvoiceNextNumberSchema, InvoicePaymentInputSchema, InvoicePaymentUpdateSchema, InvoiceStatusChangeSchema, InvoiceUpdateSchema,
} from '@sp/contracts';
import { addMoney, compareMoney, mulMoney, subMoney } from '@sp/domain';
import { translate } from '@sp/messages';
import { sarajevoToday } from '../../config/today';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { IncomeBookService } from '../../income-book/service/income-book.service';
import { InvoicesRepository, type InvoiceUpdate, type InvoiceWrite, type LineWrite } from '../repository/invoices.repository';
import { sql } from '@sp/db';
import { pdvRatePercent, rsConfigStore } from '../../taxes/config/rs-config';
import { formatNumber, parseNumber, seriesYear } from './numbering';

type Fields = z.infer<typeof InvoiceCreateSchema>;
type Draft = Omit<Fields, 'issue'>;
type Numbered = { number: string | null; numberYear: number | null; numberSeq: number | null };
/** One cent: an invoice is settled when what is left is at most this (business 12.2.8). */
const CENT = '0.01';

const blank = (v: string | undefined | null): string | null => (v && v.trim() !== '' ? v.trim() : null);
const yearOf = (isoDate: string): number => Number(isoDate.slice(0, 4));
const addDaysIso = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysBetweenIso = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const bamOf = (currency: string, total: string): string | null => (currency === 'BAM' ? total : currency === 'EUR' ? mulMoney(total, EUR_BAM_RATE) : null);

/**
 * Totals of a document from its net lines (business 26.5.2): for an SP in PDV every line carries the PDV rate and the
 * total is gross; otherwise the lines have no rate and net = total. PDV is rounded per line.
 */
export function vatTotals(lines: LineWrite[], currency: string, rate: string | null): { lines: LineWrite[]; total: string; totalBam: string | null; totalNet: string; totalVat: string; totalVatBam: string | null } {
  // Not in PDV: no line has a rate. In PDV: a line keeps its own rate (standard or 0 with a reason), else the SP's.
  const withRate = lines.map((l) => {
    const own = rate === null ? null : (l.vatRate ?? rate);
    return { ...l, vatRate: own, vatExemptReason: own !== null && Number(own) === 0 ? (l.vatExemptReason ?? null) : null };
  });
  const totalNet = addMoney('0.00', ...withRate.map((l) => l.amount));
  const totalVat = rate ? addMoney('0.00', ...withRate.map((l) => mulMoney(l.amount, Number(l.vatRate ?? 0) / 100))) : '0.00';
  const total = addMoney(totalNet, totalVat);
  return { lines: withRate, total, totalBam: bamOf(currency, total), totalNet, totalVat, totalVatBam: bamOf(currency, totalVat) };
}

/** A stored line as input to `vatTotals`, keeping its PDV choice (null = no choice: the target date's rate applies). */
const copyLine = (l: { position: number; description: string; quantity: string; unit: string | null; unitPrice: string; amount: string; vatRate: string | null; vatExemptReason: string | null }): LineWrite => ({
  position: l.position, description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, amount: l.amount,
  ...(l.vatRate !== null ? { vatRate: l.vatRate, vatExemptReason: l.vatExemptReason } : {}),
});

/** `bih.pdv.exempt_reasons` codes on `date`. */
const exemptReasons = (date: string): Set<string> =>
  new Set(rsConfigStore.asOf(date).get<{ code: string }[]>('bih.pdv.exempt_reasons').map((r) => r.code));

/** A line of an SP in PDV has the standard rate or 0 with a known reason (business 26.5.2). */
function checkLineRates(lines: LineWrite[], standard: string, reasons: Set<string>): void {
  lines.forEach((l, k) => {
    if (l.vatRate === undefined || l.vatRate === null) return;
    const r = Number(l.vatRate);
    if (r !== 0 && r !== Number(standard)) throw new AppError('VALIDATION_FAILED', undefined, { [`lines.${k}.vat_rate`]: 'invoice_form.err_vat_rate' });
    if (r === 0 && (!l.vatExemptReason || !reasons.has(l.vatExemptReason))) {
      throw new AppError('VALIDATION_FAILED', undefined, { [`lines.${k}.vat_exempt_reason`]: 'invoice_form.err_exempt_reason' });
    }
  });
}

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

  /** The number the form fills in (business 17.2.2): highest counter of the series plus one. Only a suggestion until saved. */
  async nextNumber(ctx: ScopedContext, spId: string, input: z.infer<typeof InvoiceNextNumberSchema>): Promise<{ number: string }> {
    const setting = await this.repo.numbering(ctx.tx, spId, input.type);
    const seq = (await this.repo.maxSeq(ctx.tx, spId, input.type, seriesYear(input.issued_at, setting.resetYearly))) + 1;
    return { number: formatNumber(setting, seq, input.issued_at) };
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
    if (before.type === 'CREDIT_NOTE' || !isEditable(before.status, before.payments.length > 0, before.credited_amount)) throw new AppError('INVALID_STATE');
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
    // A credit note is only ever sent; an invoice with credit notes keeps the state they gave it.
    if (before.type === 'CREDIT_NOTE' && input.status !== 'SENT') throw new AppError('INVALID_STATE');
    if (Number(before.credited_amount) > 0 && input.status !== 'SENT') throw new AppError('INVALID_STATE');
    let values: InvoiceUpdate = { status: input.status, statusReason: null };
    if (input.status === 'ISSUED' && before.number === null) {
      values = { ...values, ...(await this.withNumber(ctx, spId, { type: before.type, issueDate: before.issued_at }, undefined)) };
    }
    // A draft without an account means "the default one" (its account may have been deleted since): settled when the document is issued.
    if (input.status === 'ISSUED' && before.status === 'DRAFT' && before.payment_account_id === null) {
      const customer = await this.repo.customer(ctx.tx, spId, before.customer_id);
      if (customer) values = { ...values, paymentAccountId: await this.repo.defaultAccount(ctx.tx, spId, customer.type, before.currency) };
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
    const full = compareMoney(paid, before.net_amount) >= 0;
    const paymentId = await this.repo.insertPayment(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, input.paid_on, amount);
    await this.write(ctx, spId, id, input.expected_version, { status: full ? 'PAID' : 'PARTIALLY_PAID', paidAmount: paid, paidAt: full ? input.paid_on : null });
    if (input.add_to_book) await this.incomeBook.createFromPayment(ctx, spId, paymentId, { optional: true });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.payment_recorded', entity: 'invoice', entityId: id, spId, before, after });
    return after;
  }

  /**
   * Corrects the date or amount of a manual payment (business 17.1.2). The amount is capped by what was open before it;
   * the status follows the new paid total and the payment's live income book entry follows the payment.
   */
  async updatePayment(ctx: ScopedContext, spId: string, id: string, paymentId: string, input: z.infer<typeof InvoicePaymentUpdateSchema>): Promise<InvoiceDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const payment = before.payments.find((p) => p.id === paymentId);
    if (!payment) throw new AppError('NOT_FOUND');
    if (payment.source !== 'MANUAL') throw new AppError('INVALID_STATE');
    const room = addMoney(before.open_amount, payment.amount);
    if (compareMoney(input.amount, '0.00') <= 0 || compareMoney(input.amount, room) > 0) {
      throw new AppError('VALIDATION_FAILED', undefined, { amount: 'invoice_form.err_price' });
    }
    await this.repo.updatePayment(ctx.tx, ctx.actor.id, id, paymentId, input.paid_on, input.amount);
    const paid = addMoney(subMoney(before.paid_amount, payment.amount), input.amount);
    const full = compareMoney(paid, before.net_amount) >= 0;
    const last = before.payments.map((p) => (p.id === paymentId ? input.paid_on : p.paid_on)).sort().at(-1) ?? input.paid_on;
    await this.write(ctx, spId, id, input.expected_version, { status: full ? 'PAID' : 'PARTIALLY_PAID', paidAmount: paid, paidAt: full ? last : null });
    await this.incomeBook.syncFromPayment(ctx, spId, paymentId);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.payment_updated', entity: 'invoice', entityId: id, spId, before, after });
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

  /* ---------------- proforma → invoice, duplicate (business 17.2.1, AC-17.2.5) ---------------- */

  /** "Napravi fakturu": copies the proforma, takes the next invoice number and links both ways. It converts only once. */
  async convert(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof InvoiceConvertSchema>): Promise<InvoiceDetail> {
    const pro = await this.get(ctx, spId, id);
    if (pro.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: pro });
    if (!canConvert(pro.status, pro.type)) throw new AppError('INVALID_STATE');
    const issuedAt = input.issued_at ?? sarajevoToday();
    const dueAt = input.due_at ?? addDaysIso(issuedAt, Math.max(0, daysBetweenIso(pro.issued_at, pro.due_at)));
    if (dueAt < issuedAt) throw new AppError('VALIDATION_FAILED', undefined, { due_at: 'invoice_form.err_due' });
    const stored = (await this.repo.stored(ctx.tx, spId, id))!;
    const copied = vatTotals((await this.repo.lines(ctx.tx, id)).map(copyLine),
      pro.currency, await this.vatRate(ctx, spId, issuedAt));
    const { lines: newLines, ...proTotals } = copied;
    const values: InvoiceWrite = {
      type: 'INVOICE', customerId: pro.customer_id, issueDate: issuedAt, dueDate: dueAt, currency: pro.currency, ...proTotals,
      incomeColumn: pro.income_column, language: pro.language, notes: pro.notes, fiscalReceiptNumber: pro.fiscal_receipt_number,
      template: pro.template, accentColor: pro.accent_color, paymentAccountId: stored.paymentAccountId, proformaId: id,
    };
    const numbering = await this.withNumber(ctx, spId, values, undefined);
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const newId = await this.repo.insert(ctx.tx, scope, { ...values, ...numbering, status: 'ISSUED' }, newLines);
    await this.write(ctx, spId, id, input.expected_version, { status: 'CONVERTED', convertedInvoiceId: newId });
    const after = await this.get(ctx, spId, newId);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.converted', entity: 'invoice', entityId: id, spId, before: pro, after });
    return after;
  }

  /** A new draft with the same customer, lines and currency and today's dates (business 17.2.1). */
  async duplicate(ctx: ScopedContext, spId: string, id: string): Promise<InvoiceDetail> {
    const src = await this.get(ctx, spId, id);
    if (src.type === 'CREDIT_NOTE') throw new AppError('INVALID_STATE');
    const stored = (await this.repo.stored(ctx.tx, spId, id))!;
    const today = sarajevoToday();
    const { lines: dupLines, ...dupTotals } = vatTotals(
      (await this.repo.lines(ctx.tx, id)).map(copyLine),
      src.currency, await this.vatRate(ctx, spId, today));
    const values: InvoiceWrite = {
      type: src.type, customerId: src.customer_id, issueDate: today, dueDate: addDaysIso(today, Math.max(0, daysBetweenIso(src.issued_at, src.due_at))),
      currency: src.currency, ...dupTotals, incomeColumn: src.income_column, language: src.language, notes: src.notes,
      fiscalReceiptNumber: null, template: src.template, accentColor: src.accent_color, paymentAccountId: stored.paymentAccountId,
    };
    const newId = await this.repo.insert(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, { ...values, status: 'DRAFT' }, dupLines);
    const after = await this.get(ctx, spId, newId);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.created', entity: 'invoice', entityId: newId, spId, after });
    return after;
  }

  /* ---------------- credit notes (business 17.2.5a) ---------------- */

  /**
   * Knjižno odobrenje: its own `CREDIT_NOTE` document and number series, never more than the invoice minus earlier credit
   * notes. The invoice's open amount is `total − payments − credit notes`; it becomes CANCELLED when nothing is left and
   * nothing was paid, and is otherwise recomputed (AC-17.2.6, AC-17.2.7).
   */
  async createCreditNote(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof CreditNoteInputSchema>): Promise<InvoiceDetail> {
    const orig = await this.get(ctx, spId, id);
    if (orig.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: orig });
    if (!canCredit(orig.status, orig.type)) throw new AppError('INVALID_STATE');
    const stored = (await this.repo.stored(ctx.tx, spId, id))!;
    const { values, lines, total } = await this.creditNote(ctx, orig, input, orig.net_amount, orig.credited_amount, stored.paymentAccountId);
    const numbering = await this.withNumber(ctx, spId, values, undefined);
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    const creditId = await this.repo.insert(ctx.tx, scope, { ...values, ...numbering, status: 'ISSUED' }, lines);
    const credited = addMoney(orig.credited_amount, total);
    await this.write(ctx, spId, id, input.expected_version, { creditedAmount: credited, ...(await this.settled(ctx, spId, orig, credited)) });
    const after = await this.get(ctx, spId, creditId);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.credit_note_created', entity: 'invoice', entityId: creditId, spId, before: orig, after });
    return after;
  }

  /**
   * Corrects a credit note (business 17.2.5a): date, reason and what it credits, with the same rules as creating one and
   * its number kept. Not once a refund was booked against it. The invoice it corrects is recomputed; one this note had
   * cancelled opens again when something is left to pay.
   */
  async updateCreditNote(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof CreditNoteInputSchema>): Promise<InvoiceDetail> {
    const note = await this.get(ctx, spId, id);
    if (note.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: note });
    if (note.type !== 'CREDIT_NOTE' || !note.credit_of || note.status === 'CANCELLED') throw new AppError('INVALID_STATE');
    const refunded = await ctx.tx.execute(sql`SELECT 1 FROM income_entry WHERE credit_note_id = ${id} AND status = 'ACTIVE' LIMIT 1`);
    if (compareMoney(note.paid_amount, '0.00') > 0 || refunded.rows.length > 0) throw new AppError('INVALID_STATE');
    const orig = await this.get(ctx, spId, note.credit_of.id);
    const others = subMoney(orig.credited_amount, note.amount);
    const stored = (await this.repo.stored(ctx.tx, spId, id))!;
    const { values, lines, total } = await this.creditNote(ctx, orig, input, addMoney(orig.net_amount, note.amount), others, stored.paymentAccountId);
    const { type: _type, ...rest } = values;
    await this.write(ctx, spId, id, input.expected_version, rest, lines);
    const credited = addMoney(others, total);
    const settled = await this.settled(ctx, spId, orig, credited);
    const reopen = orig.status === 'CANCELLED' && orig.status_reason === CREDIT_NOTE_REASON && !settled.status
      ? { status: orig.sent_at ? 'SENT' as const : 'ISSUED' as const, statusReason: null } : {};
    await this.write(ctx, spId, orig.id, orig.version, { creditedAmount: credited, ...settled, ...reopen });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.credit_note_updated', entity: 'invoice', entityId: id, spId, before: note, after });
    return after;
  }

  /**
   * The values and lines of a credit note on `orig`: chosen lines, or the whole rest. `creditable` is the most it may
   * credit; `creditedByOthers` what other credit notes already took.
   */
  private async creditNote(
    ctx: ScopedContext, orig: InvoiceDetail, input: z.infer<typeof CreditNoteInputSchema>, creditable: string, creditedByOthers: string, paymentAccountId: string | null,
  ): Promise<{ values: InvoiceWrite; lines: LineWrite[]; total: string }> {
    const origLines = await this.repo.lines(ctx.tx, orig.id);
    const origRate = origLines.find((l) => l.vatRate !== null)?.vatRate ?? null;
    let lines: LineWrite[];
    if (input.lines) {
      lines = input.lines.map((l, k) => ({
        position: k + 1, description: l.description.trim(), quantity: l.quantity, unit: blank(l.unit), unitPrice: l.unit_price, amount: mulMoney(l.unit_price, l.quantity),
        ...(l.vat_rate !== undefined ? { vatRate: l.vat_rate } : {}), vatExemptReason: blank(l.vat_exempt_reason),
      }));
      if (origRate !== null) checkLineRates(lines, origRate, exemptReasons(input.issued_at));
    } else if (Number(creditedByOthers) === 0) {
      lines = origLines.map(copyLine);
    } else {
      // The rest is gross. One net line per PDV rate of the invoice, in proportion to that rate's net, so each rate's
      // PDV is reversed in its share: Σ restNet_r × (1 + r) = rest.
      const label = translate(orig.language, 'credit_note.rest_line', { number: orig.number ?? '' });
      const groups = new Map<string, { rate: string | null; reason: string | null; net: string }>();
      for (const l of origLines) {
        const key = `${l.vatRate ?? ''}|${l.vatExemptReason ?? ''}`;
        const g = groups.get(key) ?? { rate: l.vatRate, reason: l.vatExemptReason, net: '0.00' };
        g.net = addMoney(g.net, l.amount);
        groups.set(key, g);
      }
      // Split the gross rest by each rate's gross share; the last line takes what rounding leaves, so the sum is exact.
      const list = [...groups.values()].map((g) => ({ ...g, gross: Number(g.net) * (1 + Number(g.rate ?? 0) / 100) }));
      const grossAll = list.reduce((a, g) => a + g.gross, 0) || 1;
      let left = creditable;
      lines = list.map((g, k) => {
        const factor = 1 + Number(g.rate ?? 0) / 100;
        const grossPart = k === list.length - 1 ? left : mulMoney(creditable, g.gross / grossAll);
        let net = mulMoney(grossPart, 1 / factor);
        // Net rounded so that net + its rounded PDV never exceeds the gross part.
        while (compareMoney(addMoney(net, mulMoney(net, factor - 1)), grossPart) > 0) net = subMoney(net, CENT);
        left = subMoney(left, addMoney(net, mulMoney(net, factor - 1)));
        return { position: k + 1, description: label, quantity: '1', unit: null, unitPrice: net, amount: net, vatRate: g.rate, vatExemptReason: g.reason };
      });
    }
    // PDV follows the original invoice: a credit note reverses its PDV (business 26.5.2).
    const credit = vatTotals(lines, orig.currency, origRate);
    const total = credit.total;
    if (compareMoney(total, '0.00') <= 0 || compareMoney(total, creditable) > 0) {
      throw new AppError('VALIDATION_FAILED', undefined, { lines: 'invoice_credit.err_over' });
    }
    const values: InvoiceWrite = {
      type: 'CREDIT_NOTE', customerId: orig.customer_id, issueDate: input.issued_at, dueDate: input.issued_at, currency: orig.currency, total, totalBam: credit.totalBam, totalNet: credit.totalNet, totalVat: credit.totalVat, totalVatBam: credit.totalVatBam,
      incomeColumn: orig.income_column, language: orig.language, notes: blank(input.reason), fiscalReceiptNumber: null,
      template: orig.template, accentColor: orig.accent_color, paymentAccountId, creditOfInvoiceId: orig.id,
    };
    return { values, lines: credit.lines, total };
  }

  /** Status of an invoice after its credited amount changed (AC-17.2.6, AC-17.2.7). */
  private async settled(ctx: ScopedContext, spId: string, orig: InvoiceDetail, credited: string): Promise<InvoiceUpdate> {
    const net = subMoney(orig.amount, credited);
    const stored = (await this.repo.stored(ctx.tx, spId, orig.id))!;
    const paid = orig.paid_amount;
    const settledAmount = addMoney(paid, stored.writtenOffAmount);
    if (compareMoney(net, CENT) < 0 && compareMoney(paid, '0.00') === 0) return { status: 'CANCELLED', statusReason: CREDIT_NOTE_REASON };
    if (compareMoney(paid, '0.00') > 0) {
      const done = compareMoney(settledAmount, subMoney(net, CENT)) >= 0;
      const last = orig.payments.map((p) => p.paid_on).sort().at(-1) ?? null;
      return { status: done ? 'PAID' : 'PARTIALLY_PAID', paidAt: done ? (orig.paid_at ?? last) : null };
    }
    return {};
  }

  /* ---------------- building and numbering ---------------- */

  /** Values of an unsaved draft for "Pregled PDF": the same rules as saving, nothing written. */
  async previewValues(ctx: ScopedContext, spId: string, input: Draft | z.infer<typeof InvoiceUpdateSchema>) {
    const built = await this.build(ctx, spId, input);
    const next = await this.nextNumber(ctx, spId, { type: built.values.type, issued_at: built.values.issueDate });
    return { ...built, number: blank(input.number) ?? next.number };
  }

  /** What the invoice dialog offers per line for a document issued on `date` (business 26.5.2). */
  async vatOptions(ctx: ScopedContext, spId: string, date: string): Promise<{ rate: string | null; exempt_reasons: { code: string; label: string }[] }> {
    const rate = await this.vatRate(ctx, spId, date);
    return { rate, exempt_reasons: rate === null ? [] : rsConfigStore.asOf(date).get<{ code: string; label: string }[]>('bih.pdv.exempt_reasons') };
  }

  /** The PDV rate for a document of the SP issued on `date`: null unless the SP is in PDV that day (business 26.1). */
  private async vatRate(ctx: ScopedContext, spId: string, date: string): Promise<string | null> {
    const r = await ctx.tx.execute(sql`SELECT pdv_status FROM sp_regime_period WHERE sp_id = ${spId} AND valid_from <= ${date}::date AND (valid_to IS NULL OR valid_to >= ${date}::date) ORDER BY valid_from DESC LIMIT 1`);
    return (r.rows[0] as { pdv_status?: string } | undefined)?.pdv_status === 'IN_PDV' ? pdvRatePercent(date) : null;
  }

  /** Input to columns: customer defaults, line amounts rounded per line, total and the display-only BAM figure. */
  private async build(ctx: ScopedContext, spId: string, input: Draft | z.infer<typeof InvoiceUpdateSchema>): Promise<{ values: InvoiceWrite; lines: LineWrite[] }> {
    const customer = await this.repo.customer(ctx.tx, spId, input.customer_id);
    if (!customer) throw new AppError('VALIDATION_FAILED', undefined, { customer_id: 'invoice_form.err_customer' });
    const netLines: LineWrite[] = input.lines.map((l, k) => ({
      position: k + 1,
      description: l.description.trim(),
      quantity: l.quantity,
      unit: blank(l.unit),
      unitPrice: l.unit_price,
      amount: mulMoney(l.unit_price, l.quantity),
      ...(l.vat_rate !== undefined ? { vatRate: l.vat_rate } : {}),
      vatExemptReason: blank(l.vat_exempt_reason),
    }));
    const currency = input.currency ?? (customer.currency?.trim() as 'BAM' | 'EUR' | 'USD' | undefined) ?? 'BAM';
    const spRate = await this.vatRate(ctx, spId, input.issued_at);
    if (spRate !== null) checkLineRates(netLines, spRate, exemptReasons(input.issued_at));
    const { lines, ...totals } = vatTotals(netLines, currency, spRate);
    let paymentAccountId: string | null;
    if (input.payment_account_id) {
      if (!(await this.repo.account(ctx.tx, spId, input.payment_account_id))) throw new AppError('VALIDATION_FAILED', undefined, { payment_account_id: 'errors.NOT_FOUND' });
      paymentAccountId = input.payment_account_id;
    } else {
      paymentAccountId = await this.repo.defaultAccount(ctx.tx, spId, customer.type, currency);
    }
    return {
      lines,
      values: {
        type: input.type,
        customerId: input.customer_id,
        issueDate: input.issued_at,
        dueDate: input.due_at,
        currency,
        ...totals,
        incomeColumn: input.income_column ?? (customer.incomeColumn as InvoiceWrite['incomeColumn'] | null) ?? 'services',
        language: input.language ?? (customer.language as 'ba' | 'en'),
        notes: blank(input.notes),
        fiscalReceiptNumber: customer.type === 'DOMESTIC_PERSON' ? blank(input.fiscal_receipt_number) : null,
        template: input.template ?? null,
        accentColor: input.accent_color ?? null,
        paymentAccountId,
      },
    };
  }

  /** The next free number of the series, for the "taken" answer and issuing. Call inside the series lock. */
  private async suggest(ctx: ScopedContext, spId: string, type: InvoiceType, issueDate: string): Promise<string> {
    const setting = await this.repo.numbering(ctx.tx, spId, type);
    return formatNumber(setting, (await this.repo.maxSeq(ctx.tx, spId, type, seriesYear(issueDate, setting.resetYearly))) + 1, issueDate);
  }

  /** A hand-typed number (or none, for a draft): checked for uniqueness inside the series lock. */
  private async suppliedNumber(ctx: ScopedContext, spId: string, v: Pick<InvoiceWrite, 'type' | 'issueDate'>, number: string | undefined, excludeId?: string): Promise<Numbered> {
    const wanted = blank(number);
    if (!wanted) return { number: null, numberYear: null, numberSeq: null };
    const setting = await this.repo.numbering(ctx.tx, spId, v.type);
    const parsed = parseNumber(setting.pattern, wanted);
    const year = setting.resetYearly ? (parsed?.year ?? yearOf(v.issueDate)) : 0;
    await this.repo.lockSeries(ctx.tx, spId, v.type, year);
    if (await this.repo.numberTaken(ctx.tx, spId, v.type, year, wanted, excludeId)) {
      // The caller gets the number to use instead (AC-17.2.2).
      throw new AppError('INVOICE_NUMBER_TAKEN', { number: wanted, suggested: await this.suggest(ctx, spId, v.type, v.issueDate) }, { number: 'errors.INVOICE_NUMBER_TAKEN' });
    }
    return { number: wanted, numberYear: year, numberSeq: parsed?.seq ?? null };
  }

  /** Issuing: the next counter of the series, or the supplied number. Gaps are allowed; a counter is never reused. */
  private async withNumber(ctx: ScopedContext, spId: string, v: Pick<InvoiceWrite, 'type' | 'issueDate'>, number: string | undefined): Promise<Numbered> {
    if (blank(number)) return this.suppliedNumber(ctx, spId, v, number);
    const setting = await this.repo.numbering(ctx.tx, spId, v.type);
    const year = seriesYear(v.issueDate, setting.resetYearly);
    await this.repo.lockSeries(ctx.tx, spId, v.type, year);
    const seq = (await this.repo.maxSeq(ctx.tx, spId, v.type, year)) + 1;
    return { number: formatNumber(setting, seq, v.issueDate), numberYear: year, numberSeq: seq };
  }

  private async write(ctx: ScopedContext, spId: string, id: string, expected: number, values: InvoiceUpdate, lines?: LineWrite[]): Promise<void> {
    const ok = await this.repo.update(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, expected, values, lines);
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
  }
}
