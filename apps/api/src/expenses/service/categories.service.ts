import { Inject, Injectable } from '@nestjs/common';
import { AppError, type ExpenseCategory } from '@sp/contracts';
import type { CategoryFieldsSchema, CategoryUpdateSchema } from '@sp/contracts';
import type { z } from 'zod';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { ExpensesRepository } from '../repository/expenses.repository';

/** Business categories are the firm's (shared by all its SPs) with optional per-SP extras (business 14.2). */
@Injectable()
export class CategoriesService {
  constructor(@Inject(ExpensesRepository) private readonly repo: ExpensesRepository) {}

  /** Categories offered to one SP's pickers. Seeds the firm's defaults on first use. */
  /** Seeds the firm's default categories once. */
  async ensureSeeded(ctx: ScopedContext): Promise<void> {
    await this.repo.ensureSeeded(ctx.tx, ctx.firmId, ctx.actor.id);
  }

  async listForSp(ctx: ScopedContext, spId: string): Promise<{ items: ExpenseCategory[] }> {
    await this.repo.ensureSeeded(ctx.tx, ctx.firmId, ctx.actor.id);
    return { items: await this.repo.categories(ctx.tx, spId) };
  }

  async listForFirm(ctx: ScopedContext): Promise<{ items: ExpenseCategory[] }> {
    await this.repo.ensureSeeded(ctx.tx, ctx.firmId, ctx.actor.id);
    return { items: await this.repo.categories(ctx.tx, null) };
  }

  async create(ctx: ScopedContext, input: z.output<typeof CategoryFieldsSchema>): Promise<ExpenseCategory> {
    await this.repo.ensureSeeded(ctx.tx, ctx.firmId, ctx.actor.id);
    const bad = (field: string) => new AppError('VALIDATION_FAILED', undefined, { [field]: 'common.required' });
    if (input.sp_id && !(await this.repo.spBelongsToFirm(ctx.tx, ctx.firmId, input.sp_id))) throw new AppError('NOT_FOUND');
    if (input.parent_id) {
      const parent = await this.repo.category(ctx.tx, input.parent_id);
      // One level of subcategories (business 14.2): the parent is a live top-level category.
      if (!parent || parent.archived || parent.parentId !== null) throw bad('parent_id');
    }
    const sortOrder = (await this.repo.maxSort(ctx.tx, ctx.firmId)) + 10;
    const id = await this.repo.insertCategory(ctx.tx, ctx.firmId, ctx.actor.id, {
      nameBa: input.name_ba, nameEn: input.name_en, description: input.description, color: input.color, parentId: input.parent_id ?? null, spId: input.sp_id ?? null, sortOrder,
      bookColumn: input.book_column ?? null, deductibleShare: input.deductible_share ?? null,
    });
    const after = await this.view(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'category.created', entity: 'expense_category', entityId: id, spId: after.sp_id, after });
    return after;
  }

  /** Rename, recolor, reorder, edit the description. Expenses reference the id, so nothing else changes (AC-14.2). */
  async update(ctx: ScopedContext, id: string, input: z.infer<typeof CategoryUpdateSchema>): Promise<ExpenseCategory> {
    const before = await this.view(ctx, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const ok = await this.repo.updateCategory(ctx.tx, ctx.actor.id, id, input.expected_version, {
      ...(input.name_ba !== undefined ? { nameBa: input.name_ba } : {}),
      ...(input.name_en !== undefined ? { nameEn: input.name_en } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
      ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
      ...(input.book_column !== undefined ? { bookColumn: input.book_column } : {}),
      ...(input.deductible_share !== undefined ? { deductibleShare: input.deductible_share } : {}),
    });
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.view(ctx, id) });
    const after = await this.view(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: 'category.updated', entity: 'expense_category', entityId: id, spId: after.sp_id, before, after });
    return after;
  }

  /** Hidden from pickers; existing expenses keep it. A used category is never hard-deleted (business 14.2). */
  archive(ctx: ScopedContext, id: string, expectedVersion: number): Promise<ExpenseCategory> {
    return this.setArchived(ctx, id, expectedVersion, true);
  }
  restore(ctx: ScopedContext, id: string, expectedVersion: number): Promise<ExpenseCategory> {
    return this.setArchived(ctx, id, expectedVersion, false);
  }

  /** Moves all expenses of A to B, then archives A (AC-14.1). */
  async merge(ctx: ScopedContext, id: string, intoId: string, expectedVersion: number): Promise<{ moved_expenses: number; into: ExpenseCategory }> {
    const from = await this.view(ctx, id);
    const into = await this.view(ctx, intoId);
    if (from.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: from });
    if (id === intoId) throw new AppError('VALIDATION_FAILED', undefined, { into_id: 'common.required' });
    // The target must be usable wherever the source was: a firm-wide category can only merge into a firm-wide one.
    if (from.archived || into.archived || (from.sp_id === null && into.sp_id !== null) || (from.sp_id !== null && into.sp_id !== null && from.sp_id !== into.sp_id)) {
      throw new AppError('INVALID_STATE');
    }
    if ((await this.repo.childCount(ctx.tx, id)) > 0) throw new AppError('INVALID_STATE');
    const moved = await this.repo.moveExpenses(ctx.tx, ctx.actor.id, id, intoId);
    const ok = await this.repo.updateCategory(ctx.tx, ctx.actor.id, id, expectedVersion, { archived: true, mergedInto: intoId });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    const after = await this.view(ctx, intoId);
    await recordAudit(ctx.tx, ctx, { action: 'category.merged', entity: 'expense_category', entityId: id, spId: from.sp_id, before: from, after: { into: intoId, moved_expenses: moved } });
    return { moved_expenses: moved, into: after };
  }

  private async setArchived(ctx: ScopedContext, id: string, expectedVersion: number, archived: boolean): Promise<ExpenseCategory> {
    const before = await this.view(ctx, id);
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    const ok = await this.repo.updateCategory(ctx.tx, ctx.actor.id, id, expectedVersion, { archived, ...(archived ? {} : { mergedInto: null }) });
    if (!ok) throw new AppError('VERSION_CONFLICT');
    const after = await this.view(ctx, id);
    await recordAudit(ctx.tx, ctx, { action: archived ? 'category.archived' : 'category.restored', entity: 'expense_category', entityId: id, spId: after.sp_id, before, after });
    return after;
  }

  private async view(ctx: ScopedContext, id: string): Promise<ExpenseCategory> {
    const row = await this.repo.categoryView(ctx.tx, id, null);
    if (!row || row.code) throw new AppError('NOT_FOUND');
    return row;
  }
}
