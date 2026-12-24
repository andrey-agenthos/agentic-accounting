import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, EUR_BAM_RATE, isSystemCategory,
  type Currency, type ExpenseClass, type ExpenseDetail, type ExpenseRow, type ExpenseSummary, type LinkCandidate, type ListInput, type ListOutput, type SystemCategory,
} from '@sp/contracts';
import type { ExpenseCategorizeSchema, ExpenseCreateSchema, ExpenseUpdateSchema } from '@sp/contracts';
import { compareMoney, mulMoney, nameKey, normalizeName, subMoney } from '@sp/domain';
import type { z } from 'zod';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { ExpensesRepository } from '../repository/expenses.repository';

/** What the service needs of a request: the transaction, the firm and who acts. Matching and jobs pass the same shape. */
export type LedgerContext = Pick<ScopedContext, 'tx' | 'firmId' | 'actor' | 'requestId'>;

/** Input of the seam used by the matching slice (business 14.1): an OUT line that became an expense. */
export type StatementExpenseInput = {
  statementLineId: string;
  /** The bank posting date. */
  date: string;
  title: string;
  /** Positive amount in `currency`. */
  amount: string;
  currency: Currency;
  /** A business category uuid or a system code; null leaves it uncategorised. */
  categoryId?: string | null;
  supplier?: string | null;
  /** Set by the engine; anything but EXPENSE is not editable by the user (business 14.1). */
  class?: ExpenseClass;
  obligationIds?: string[];
};

/** A category as the tables keep it: a business one by id, a system one by its code, both null = uncategorised. */
export type CategoryColumns = { categoryId: string | null; systemCategory: SystemCategory | null };
export const categoryColumns = (id: string | null | undefined): CategoryColumns =>
  id && isSystemCategory(id) ? { categoryId: null, systemCategory: id } : { categoryId: id || null, systemCategory: null };

/** A user's expense that a bank line took over, as it was before (for undo). */
export type LinkedExpense = { expenseId: string; date: string };

/** BAM at the date's rate: 1:1, EUR at the currency-board peg, anything else has no rate (R-14.3). */
export function toBam(amount: string, currency: Currency): string | null {
  return currency === 'BAM' ? amount : currency === 'EUR' ? mulMoney(amount, EUR_BAM_RATE) : null;
}
const blank = (v: string | null | undefined): string | null => (v && v.trim() !== '' ? v.trim() : null);
/** Class → system category (business 14.2): what the engine files under taxes, fees, bank and accounting. */
const SYSTEM_OF: Partial<Record<ExpenseClass, SystemCategory>> = {
  BANK_FEE: 'SYS_BANK', CONTRIBUTION_PAYMENT: 'SYS_TAXES', INCOME_TAX_PAYMENT: 'SYS_TAXES', OTHER_PUBLIC_REVENUE: 'SYS_FEES_PUBLIC', SERVICE_FEE_PAYMENT: 'SYS_ACCOUNTING',
};

@Injectable()
export class ExpensesService {
  constructor(@Inject(ExpensesRepository) private readonly repo: ExpensesRepository) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<ExpenseRow>> {
    return this.repo.list(ctx.tx, spId, input);
  }

  summary(ctx: ScopedContext, spId: string, from: string, to: string): Promise<ExpenseSummary> {
    return this.repo.summary(ctx.tx, spId, from, to);
  }

  async linkCandidates(ctx: ScopedContext, spId: string, date: string, amount: string, currency: string): Promise<{ items: LinkCandidate[] }> {
    return { items: await this.repo.linkCandidates(ctx.tx, spId, date, amount, currency) };
  }

  async get(ctx: ScopedContext, spId: string, id: string): Promise<ExpenseDetail> {
    const row = await this.repo.find(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  /** A hand-typed expense (cash). Given a bank line it becomes that line's expense instead of a second record (business 14.3). */
  async create(ctx: ScopedContext, spId: string, input: z.output<typeof ExpenseCreateSchema>): Promise<ExpenseDetail> {
    const target = await this.resolveCategory(ctx, spId, input.category_id);
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    let { date, amount, currency } = input;
    let source: 'MANUAL' | 'STATEMENT' = 'MANUAL';
    if (input.statement_line_id) {
      const line = await this.repo.freeOutLine(ctx.tx, spId, input.statement_line_id);
      if (!line) throw new AppError('INVALID_STATE');
      ({ date, amount, currency } = { date: line.postedAt, amount: line.amount, currency: line.currency });
      source = 'STATEMENT';
    }
    const id = await this.repo.insert(ctx.tx, scope, {
      date, title: input.title, amount, currency, amountBam: toBam(amount, currency), ...target, supplier: blank(input.supplier), class: 'EXPENSE', source,
      statementLineId: input.statement_line_id ?? null, notes: blank(input.notes),
    });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.created', entity: 'expense', entityId: id, spId, after });
    return after;
  }

  async update(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof ExpenseUpdateSchema>): Promise<ExpenseDetail> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const hand = before.source === 'MANUAL';
    // The date and amount of a bank or document expense come from the bank or the document.
    const changesMoney = (input.date !== undefined && input.date !== before.date)
      || (input.amount !== undefined && input.amount !== before.amount)
      || (input.currency !== undefined && input.currency !== before.currency);
    if (!hand && changesMoney) throw new AppError('INVALID_STATE');
    const target = await this.resolveCategory(ctx, spId, input.category_id);
    const amount = input.amount ?? before.amount;
    const currency = input.currency ?? before.currency;
    if (before.status === 'STORNO') throw new AppError('INVALID_STATE');
    // Input PDV is a part of the BAM amount (business 26.6).
    const bam = hand ? toBam(amount, currency) : before.amount_bam;
    if (input.vat_amount !== undefined && Number(input.vat_amount) > Number(bam ?? amount)) {
      throw new AppError('VALIDATION_FAILED', undefined, { vat_amount: 'expense_form.err_vat' });
    }
    if (input.supplier_invoice_id && !(await this.repo.supplierInvoiceExists(ctx.tx, spId, input.supplier_invoice_id))) throw new AppError('NOT_FOUND');
    const ok = await this.repo.update(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, input.expected_version, {
      title: input.title, ...target,
      ...(input.supplier !== undefined ? { supplier: blank(input.supplier) } : {}),
      ...(input.notes !== undefined ? { notes: blank(input.notes) } : {}),
      ...(input.book_column !== undefined ? { bookColumn: input.book_column } : {}),
      ...(input.deductible_share !== undefined ? { deductibleShare: input.deductible_share } : {}),
      ...(input.vat_amount !== undefined ? { vatAmount: input.vat_amount } : {}),
      ...(input.supplier_invoice_id !== undefined ? { supplierInvoiceId: input.supplier_invoice_id } : {}),
      ...(hand ? { date: input.date ?? before.date, amount, currency, amountBam: toBam(amount, currency) } : {}),
    });
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
    if ((input.category_id ?? null) !== before.category_id) await this.repo.teachRules(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, [id], target);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.updated', entity: 'expense', entityId: id, spId, before, after });
    return after;
  }

  /**
   * Sets one category on many expenses, and with `apply_to_similar` on every other expense of the same supplier.
   * The rules behind the bank lines of those expenses remember the new category (business 12.4.3, AC-14.4).
   */
  async categorize(ctx: ScopedContext, spId: string, input: z.output<typeof ExpenseCategorizeSchema>): Promise<{ updated: number }> {
    const target = await this.resolveCategory(ctx, spId, input.category_id);
    const ids = [...new Set(input.ids)];
    const found = await Promise.all(ids.map((id) => this.repo.find(ctx.tx, spId, id)));
    if (found.some((r) => !r)) throw new AppError('NOT_FOUND');
    const changed = await this.repo.categorize(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, ids, target, input.apply_to_similar);
    await this.repo.teachRules(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, changed, target);
    await recordAudit(ctx.tx, ctx, { action: 'expense.categorized', entity: 'expense', entityId: ids[0]!, spId, after: { category_id: input.category_id, ids: changed } });
    return { updated: changed.length };
  }

  async similar(ctx: ScopedContext, spId: string, id: string, categoryId: string | null): Promise<{ count: number }> {
    await this.get(ctx, spId, id);
    const target = await this.resolveCategory(ctx, spId, categoryId);
    return { count: await this.repo.similarCount(ctx.tx, spId, id, target) };
  }

  /**
   * R-14.1: a statement or document expense is never deleted here; the user changes the line decision instead.
   * A manual expense of an SP that kept business books on its date is cancelled (storno) instead of removed, so its
   * expense-book number stays in the book (business 26.6). Returns which of the two happened.
   */
  async delete(ctx: ScopedContext, spId: string, id: string): Promise<{ storno: boolean }> {
    const before = await this.get(ctx, spId, id);
    if (before.source !== 'MANUAL' || before.status === 'STORNO') throw new AppError('INVALID_STATE');
    if ((await this.repo.regimeOn(ctx.tx, spId, before.date)) === 'STANDARD') {
      await this.repo.storno(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id);
      await recordAudit(ctx.tx, ctx, { action: 'expense.cancelled', entity: 'expense', entityId: id, spId, before, after: await this.get(ctx, spId, id) });
      return { storno: true };
    }
    await this.repo.remove(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.deleted', entity: 'expense', entityId: id, spId, before });
    return { storno: false };
  }

  // ── Seams for other slices ──────────────────────────────────────────────────────────────

  /**
   * Called by the matching slice when an OUT line resolves to an expense (business 14.1). One line, one expense:
   * a repeat call returns the existing one. A class other than EXPENSE files it under its system category.
   */
  async createFromStatementLine(ctx: LedgerContext, spId: string, input: StatementExpenseInput): Promise<ExpenseDetail> {
    const existing = await this.repo.findByLine(ctx.tx, spId, input.statementLineId);
    if (existing) return existing;
    const klass = input.class ?? 'EXPENSE';
    const system = SYSTEM_OF[klass] ?? null;
    const given = input.categoryId ?? null;
    const target = categoryColumns(system ?? given);
    const amountBam = toBam(input.amount, input.currency);
    const supplierInvoice = klass === 'EXPENSE' && amountBam ? await this.supplierInvoiceFor(ctx, spId, input.statementLineId, amountBam, input.supplier ?? null) : null;
    const id = await this.repo.insert(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, {
      date: input.date, title: input.title, amount: input.amount, currency: input.currency, amountBam, ...target,
      supplier: blank(input.supplier) ?? supplierInvoice?.supplierName ?? null, class: klass, source: 'STATEMENT', statementLineId: input.statementLineId, notes: null,
      ...(input.obligationIds && input.obligationIds.length > 0 ? { obligationIds: input.obligationIds } : {}),
      ...(supplierInvoice ? { supplierInvoiceId: supplierInvoice.id } : {}),
    });
    const after = (await this.repo.find(ctx.tx, spId, id))!;
    await recordAudit(ctx.tx, ctx, { action: 'expense.created', entity: 'expense', entityId: id, spId, after });
    return after;
  }

  /**
   * The open supplier invoice a bank outflow pays (business 12.3.3, 26.7): the amount equals what is left to pay
   * (±0.01) and either its number is in the payment text or the supplier name key equals the counterparty's. Only a
   * single candidate links; anything else is left for the user ("Poveži s ulaznom fakturom" in the expense drawer).
   */
  private async supplierInvoiceFor(ctx: LedgerContext, spId: string, lineId: string, amountBam: string, supplier: string | null): Promise<{ id: string; supplierName: string } | null> {
    const open = (await this.repo.openSupplierInvoices(ctx.tx, spId)).filter((x) => compareMoney(subMoney(x.open, amountBam).replace('-', ''), '0.01') <= 0);
    if (open.length === 0) return null;
    const text = normalizeName(await this.repo.lineText(ctx.tx, lineId));
    const party = nameKey(supplier ?? (await this.repo.counterpartyOf(ctx.tx, lineId)) ?? '');
    const byNumber = open.filter((x) => {
      const n = normalizeName(x.number);
      return n.length >= 2 && ` ${text} `.includes(` ${n} `);
    });
    const byName = party ? open.filter((x) => nameKey(x.supplierName) === party) : [];
    const pick = byNumber.length === 1 ? byNumber[0] : byNumber.length === 0 && byName.length === 1 ? byName[0] : undefined;
    return pick ? { id: pick.id, supplierName: pick.supplierName } : null;
  }

  /** The category of a bank line was changed where the line is (business 12.5.2): its expense follows. Nothing when it has none yet. */
  async categorizeLine(ctx: LedgerContext, spId: string, lineId: string, target: CategoryColumns): Promise<void> {
    const before = await this.repo.findByLine(ctx.tx, spId, lineId);
    if (!before) return;
    const changed = await this.repo.categorize(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, [before.id], target, false);
    if (changed.length > 0) await recordAudit(ctx.tx, ctx, { action: 'expense.categorized', entity: 'expense', entityId: before.id, spId, after: { category_id: target.categoryId ?? target.systemCategory, ids: changed } });
  }

  /** Undoing a line decision removes the expense it made (business 12, 14.1). Returns whether one existed. */
  async removeForStatementLine(ctx: LedgerContext, spId: string, statementLineId: string): Promise<boolean> {
    const before = await this.repo.findByLine(ctx.tx, spId, statementLineId);
    if (!before) return false;
    await this.repo.remove(ctx.tx, spId, before.id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.deleted', entity: 'expense', entityId: before.id, spId, before });
    return true;
  }

  /** The expense the user linked to this bank line by hand (business 14.3), if there is one. */
  async linkedToLine(ctx: LedgerContext, spId: string, lineId: string): Promise<LinkedExpense | undefined> {
    const row = await this.repo.findByLine(ctx.tx, spId, lineId);
    return row ? { expenseId: row.id, date: row.date } : undefined;
  }

  /**
   * A bank line turns out to be an expense typed by hand (business 12.3.4): that expense gets the line and the bank date
   * instead of a second one. Its date never leaves its year, so the expense book keeps its numbers. Undefined when the
   * expense is gone or already has a line.
   */
  async linkToLine(ctx: LedgerContext, spId: string, id: string, v: { lineId: string; date: string }): Promise<LinkedExpense | undefined> {
    const before = await this.repo.find(ctx.tx, spId, id);
    if (!before || before.source !== 'MANUAL' || before.status !== 'ACTIVE' || before.statement_line_id) return undefined;
    const date = v.date.slice(0, 4) === before.date.slice(0, 4) ? v.date : before.date;
    await this.repo.setLine(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, { statementLineId: v.lineId, source: 'STATEMENT', date });
    await recordAudit(ctx.tx, ctx, { action: 'expense.linked', entity: 'expense', entityId: id, spId, before: { date: before.date, source: before.source }, after: { date, source: 'STATEMENT', statement_line_id: v.lineId } });
    return { expenseId: id, date: before.date };
  }

  /** Undo of `linkToLine`, or of a link made by hand: the expense is the user's again, as it was. */
  async releaseFromLine(ctx: LedgerContext, spId: string, lineId: string, was?: LinkedExpense): Promise<void> {
    const before = await this.repo.findByLine(ctx.tx, spId, lineId);
    if (!before) return;
    const date = was?.date ?? before.date;
    await this.repo.setLine(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, before.id, { statementLineId: null, source: 'MANUAL', date });
    await recordAudit(ctx.tx, ctx, { action: 'expense.unlinked', entity: 'expense', entityId: before.id, spId, before: { date: before.date, statement_line_id: lineId }, after: { date, source: 'MANUAL' } });
  }

  /** Before the lines of a statement are deleted: expenses still linked to them by hand stay with the user. */
  async releaseFromStatement(ctx: LedgerContext, spId: string, statementId: string): Promise<void> {
    for (const lineId of await this.repo.linesWithExpense(ctx.tx, spId, statementId)) await this.releaseFromLine(ctx, spId, lineId);
  }

  /** Whether `resolveCategory` would accept the id. */
  async categoryUsable(ctx: LedgerContext, spId: string, id: string): Promise<boolean> {
    try { await this.resolveCategory(ctx, spId, id); return true; } catch (e) { if (e instanceof AppError) return false; throw e; }
  }

  /** A category the SP may use: a system one, or a live business category of the firm (shared or this SP's own). */
  async resolveCategory(ctx: LedgerContext, spId: string, id: string | null | undefined): Promise<CategoryColumns> {
    if (!id || isSystemCategory(id)) return categoryColumns(id);
    const invalid = new AppError('VALIDATION_FAILED', undefined, { category_id: 'expense_form.err_category' });
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw invalid;
    const row = await this.repo.category(ctx.tx, id);
    if (!row || row.archived || (row.spId !== null && row.spId !== spId)) throw invalid;
    return categoryColumns(id);
  }
}
