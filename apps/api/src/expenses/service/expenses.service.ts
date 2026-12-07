import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, EUR_BAM_RATE, isSystemCategory,
  type Currency, type ExpenseClass, type ExpenseDetail, type ExpenseRow, type ExpenseSummary, type LinkCandidate, type ListInput, type ListOutput, type SystemCategory,
} from '@sp/contracts';
import type { ExpenseCategorizeSchema, ExpenseCreateSchema, ExpenseUpdateSchema } from '@sp/contracts';
import { mulMoney } from '@sp/domain';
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
    const ok = await this.repo.update(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, id, input.expected_version, {
      title: input.title, ...target,
      ...(input.supplier !== undefined ? { supplier: blank(input.supplier) } : {}),
      ...(input.notes !== undefined ? { notes: blank(input.notes) } : {}),
      ...(hand ? { date: input.date ?? before.date, amount, currency, amountBam: toBam(amount, currency) } : {}),
    });
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.updated', entity: 'expense', entityId: id, spId, before, after });
    return after;
  }

  /**
   * Sets one category on many expenses, and with `apply_to_similar` on every other expense of the same supplier.
   * Teaching the matching rule is the matching slice's concern: it listens for `expense.categorized`.
   */
  async categorize(ctx: ScopedContext, spId: string, input: z.output<typeof ExpenseCategorizeSchema>): Promise<{ updated: number }> {
    const target = await this.resolveCategory(ctx, spId, input.category_id);
    const ids = [...new Set(input.ids)];
    const found = await Promise.all(ids.map((id) => this.repo.find(ctx.tx, spId, id)));
    if (found.some((r) => !r)) throw new AppError('NOT_FOUND');
    const changed = await this.repo.categorize(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, ids, target, input.apply_to_similar);
    await recordAudit(ctx.tx, ctx, { action: 'expense.categorized', entity: 'expense', entityId: ids[0]!, spId, after: { category_id: input.category_id, ids: changed } });
    return { updated: changed.length };
  }

  async similar(ctx: ScopedContext, spId: string, id: string, categoryId: string | null): Promise<{ count: number }> {
    await this.get(ctx, spId, id);
    const target = await this.resolveCategory(ctx, spId, categoryId);
    return { count: await this.repo.similarCount(ctx.tx, spId, id, target) };
  }

  /** R-14.1: a statement or document expense is never deleted here; the user changes the line decision instead. */
  async delete(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const before = await this.get(ctx, spId, id);
    if (before.source !== 'MANUAL') throw new AppError('INVALID_STATE');
    await this.repo.remove(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.deleted', entity: 'expense', entityId: id, spId, before });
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
    const target = system
      ? { categoryId: null, systemCategory: system }
      : given && isSystemCategory(given) ? { categoryId: null, systemCategory: given } : { categoryId: given, systemCategory: null };
    const id = await this.repo.insert(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, {
      date: input.date, title: input.title, amount: input.amount, currency: input.currency, amountBam: toBam(input.amount, input.currency), ...target,
      supplier: blank(input.supplier), class: klass, source: 'STATEMENT', statementLineId: input.statementLineId, notes: null,
    });
    const after = (await this.repo.find(ctx.tx, spId, id))!;
    await recordAudit(ctx.tx, ctx, { action: 'expense.created', entity: 'expense', entityId: id, spId, after });
    return after;
  }

  /** Undoing a line decision removes the expense it made (business 12, 14.1). Returns whether one existed. */
  async removeForStatementLine(ctx: LedgerContext, spId: string, statementLineId: string): Promise<boolean> {
    const before = await this.repo.findByLine(ctx.tx, spId, statementLineId);
    if (!before) return false;
    await this.repo.remove(ctx.tx, spId, before.id);
    await recordAudit(ctx.tx, ctx, { action: 'expense.deleted', entity: 'expense', entityId: before.id, spId, before });
    return true;
  }

  // ── internals ───────────────────────────────────────────────────────────────────────────

  /** A category the SP may use: a system one, or a live business category of the firm (shared or this SP's own). */
  private async resolveCategory(ctx: ScopedContext, spId: string, id: string | null | undefined): Promise<{ categoryId: string | null; systemCategory: SystemCategory | null }> {
    if (!id) return { categoryId: null, systemCategory: null };
    if (isSystemCategory(id)) return { categoryId: null, systemCategory: id };
    const invalid = new AppError('VALIDATION_FAILED', undefined, { category_id: 'expense_form.err_category' });
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw invalid;
    const row = await this.repo.category(ctx.tx, id);
    if (!row || row.archived || (row.spId !== null && row.spId !== spId)) throw invalid;
    return { categoryId: id, systemCategory: null };
  }
}
