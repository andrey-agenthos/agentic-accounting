import { Inject, Injectable } from '@nestjs/common';
import {
  AppError, effectiveCustomerType,
  type CustomerRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import type { z } from 'zod';
import type { CustomerCreateSchema, CustomerUpdateSchema } from '@sp/contracts';
import { normalizeName } from '@sp/domain';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { CustomersRepository, type CustomerWrite } from '../repository/customers.repository';

type Fields = z.infer<typeof CustomerCreateSchema>;

const blank = (v: string | undefined): string | null => (v && v.trim() !== '' ? v.trim() : null);

/** Input to columns: empty strings become NULL, country forces FOREIGN, defaults per business 16.1 and R-16.4. */
export function toWrite(input: Fields): CustomerWrite {
  const country = input.country.toUpperCase();
  const type = effectiveCustomerType(country, input.type);
  const language = input.document_language ?? (type === 'FOREIGN' ? 'en' : 'ba');
  return {
    name: input.name.trim(),
    nameKey: normalizeName(input.name),
    country,
    type,
    taxId: blank(input.tax_id),
    pdvNumber: blank(input.pdv_number),
    email: blank(input.email),
    phone: blank(input.phone),
    address: blank(input.address),
    city: blank(input.city),
    postalCode: blank(input.postal_code),
    defaultCurrency: input.default_currency ?? (type === 'FOREIGN' ? 'EUR' : null),
    documentLanguage: language,
    numberFormat: input.number_format ?? (language === 'en' ? 'EN' : 'BA'),
    paymentTermsDays: input.payment_terms_days ?? null,
    defaultIncomeColumn: input.default_income_column ?? null,
    notes: blank(input.notes),
  };
}

@Injectable()
export class CustomersService {
  constructor(@Inject(CustomersRepository) private readonly repo: CustomersRepository) {}

  list(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<CustomerRow>> {
    return this.repo.list(ctx.tx, spId, input);
  }

  async get(ctx: ScopedContext, spId: string, id: string): Promise<CustomerRow> {
    const row = await this.repo.find(ctx.tx, spId, id);
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  async create(ctx: ScopedContext, spId: string, input: Fields): Promise<CustomerRow> {
    const values = toWrite(input);
    await this.assertNoDuplicate(ctx, spId, values, input.allow_duplicate);
    const id = await this.repo.insert(ctx.tx, { firmId: ctx.firmId, spId, actorId: ctx.actor.id }, values);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'customer.created', entity: 'customer', entityId: id, spId, after });
    return after;
  }

  async update(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof CustomerUpdateSchema>): Promise<CustomerRow> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const values = toWrite(input);
    const identityChanged = values.taxId !== before.tax_id || values.nameKey !== normalizeName(before.name) || values.country !== before.country;
    if (identityChanged) await this.assertNoDuplicate(ctx, spId, values, input.allow_duplicate, id);
    await this.write(ctx, spId, id, input.expected_version, values);
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'customer.updated', entity: 'customer', entityId: id, spId, before, after });
    return after;
  }

  archive(ctx: ScopedContext, spId: string, id: string, expectedVersion: number): Promise<CustomerRow> {
    return this.setArchived(ctx, spId, id, expectedVersion, true);
  }

  unarchive(ctx: ScopedContext, spId: string, id: string, expectedVersion: number): Promise<CustomerRow> {
    return this.setArchived(ctx, spId, id, expectedVersion, false);
  }

  /** R-16.1: a customer with invoices is archived, never deleted. */
  async delete(ctx: ScopedContext, spId: string, id: string): Promise<void> {
    const before = await this.get(ctx, spId, id);
    if ((await this.repo.invoiceCount(ctx.tx, id)) > 0) throw new AppError('CUSTOMER_HAS_INVOICES');
    await this.repo.remove(ctx.tx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'customer.deleted', entity: 'customer', entityId: id, spId, before });
  }

  private async setArchived(ctx: ScopedContext, spId: string, id: string, expectedVersion: number, archived: boolean): Promise<CustomerRow> {
    const before = await this.get(ctx, spId, id);
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    await this.write(ctx, spId, id, expectedVersion, { archivedAt: archived ? new Date() : null });
    const after = await this.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: archived ? 'customer.archived' : 'customer.unarchived', entity: 'customer', entityId: id, spId, before, after });
    return after;
  }

  private async write(ctx: ScopedContext, spId: string, id: string, expected: number, values: Parameters<CustomersRepository['update']>[5]): Promise<void> {
    const ok = await this.repo.update(ctx.tx, spId, id, expected, ctx.actor.id, values);
    if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
  }

  private async assertNoDuplicate(ctx: ScopedContext, spId: string, v: CustomerWrite, allow: boolean | undefined, excludeId?: string): Promise<void> {
    if (allow) return;
    const dup = await this.repo.findDuplicate(ctx.tx, spId, { taxId: v.taxId ?? null, nameKey: v.nameKey, country: v.country }, excludeId);
    if (dup) throw new AppError('CUSTOMER_DUPLICATE', { id: dup.id, name: dup.name });
  }
}
