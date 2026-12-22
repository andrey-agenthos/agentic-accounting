import { Injectable } from '@nestjs/common';
import type { BankAccountUse } from '@sp/contracts';
import { and, asc, desc, eq, ne, or, schema, sql, type Tx } from '@sp/db';

type Firm = typeof schema.firmSettings.$inferSelect;
type SpSet = typeof schema.spSettings.$inferSelect;

/** The only place that touches the settings tables (tech spec 02 §2.1). Tenant isolation is RLS; the SP is explicit. */
@Injectable()
export class SettingsRepository {
  // ── firm settings ───────────────────────────────────────────────────────────────────────────
  /** The row of the firm, created with its defaults on first read. */
  async firmSettings(tx: Tx, firmId: string, actorId: string | null): Promise<Firm> {
    await tx.insert(schema.firmSettings).values({ firmId, createdBy: actorId, updatedBy: actorId }).onConflictDoNothing();
    const [row] = await tx.select().from(schema.firmSettings).where(eq(schema.firmSettings.firmId, firmId));
    return row!;
  }

  async firmName(tx: Tx, firmId: string): Promise<string> {
    const [row] = await tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, firmId));
    return row!.name;
  }

  async updateFirmSettings(tx: Tx, firmId: string, expectedVersion: number, actorId: string | null, values: Partial<typeof schema.firmSettings.$inferInsert>, name: string): Promise<boolean> {
    const rows = await tx
      .update(schema.firmSettings)
      .set({ ...values, version: sql`${schema.firmSettings.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(schema.firmSettings.firmId, firmId), eq(schema.firmSettings.version, expectedVersion)))
      .returning({ id: schema.firmSettings.id });
    if (rows.length !== 1) return false;
    await tx.update(schema.firm).set({ name, updatedAt: new Date() }).where(eq(schema.firm.id, firmId));
    return true;
  }

  // ── firm bank accounts ──────────────────────────────────────────────────────────────────────
  firmAccounts(tx: Tx): Promise<(typeof schema.firmBankAccount.$inferSelect)[]> {
    return tx.select().from(schema.firmBankAccount).orderBy(desc(schema.firmBankAccount.isDefault), asc(schema.firmBankAccount.createdAt));
  }

  async firmAccount(tx: Tx, id: string): Promise<typeof schema.firmBankAccount.$inferSelect | undefined> {
    const [row] = await tx.select().from(schema.firmBankAccount).where(eq(schema.firmBankAccount.id, id));
    return row;
  }

  /** Same account number or same IBAN as another firm account (business 11.7). */
  async firmAccountTaken(tx: Tx, key: { number: string | null; iban: string | null }, exceptId?: string): Promise<boolean> {
    const a = schema.firmBankAccount;
    const same = or(key.number ? eq(a.accountNumber, key.number) : undefined, key.iban ? eq(a.iban, key.iban) : undefined);
    if (!same) return false;
    const rows = await tx.select({ id: a.id }).from(a).where(and(same, exceptId ? ne(a.id, exceptId) : undefined));
    return rows.length > 0;
  }

  async clearFirmDefault(tx: Tx): Promise<void> {
    await tx.update(schema.firmBankAccount).set({ isDefault: false }).where(eq(schema.firmBankAccount.isDefault, true));
  }

  async insertFirmAccount(tx: Tx, values: typeof schema.firmBankAccount.$inferInsert): Promise<string> {
    const [row] = await tx.insert(schema.firmBankAccount).values(values).returning({ id: schema.firmBankAccount.id });
    return row!.id;
  }

  async updateFirmAccount(tx: Tx, id: string, expectedVersion: number, actorId: string | null, values: Partial<typeof schema.firmBankAccount.$inferInsert>): Promise<boolean> {
    const rows = await tx
      .update(schema.firmBankAccount)
      .set({ ...values, version: sql`${schema.firmBankAccount.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(schema.firmBankAccount.id, id), eq(schema.firmBankAccount.version, expectedVersion)))
      .returning({ id: schema.firmBankAccount.id });
    return rows.length === 1;
  }

  async deleteFirmAccount(tx: Tx, id: string): Promise<void> {
    await tx.delete(schema.firmBankAccount).where(eq(schema.firmBankAccount.id, id));
  }

  // ── SP settings ─────────────────────────────────────────────────────────────────────────────
  /** The SP's settings row, created with defaults on first read. Writes only when the row is missing. */
  async spSettings(tx: Tx, scope: { firmId: string; spId: string; actorId: string | null }): Promise<SpSet> {
    const read = async () => (await tx.select().from(schema.spSettings).where(eq(schema.spSettings.spId, scope.spId)))[0];
    const existing = await read();
    if (existing) return existing;
    await tx.insert(schema.spSettings).values({ firmId: scope.firmId, spId: scope.spId, createdBy: scope.actorId, updatedBy: scope.actorId }).onConflictDoNothing();
    return (await read())!;
  }

  async updateSpSettings(tx: Tx, spId: string, expectedVersion: number, actorId: string | null, values: Partial<typeof schema.spSettings.$inferInsert>): Promise<boolean> {
    const rows = await tx
      .update(schema.spSettings)
      .set({ ...values, version: sql`${schema.spSettings.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(schema.spSettings.spId, spId), eq(schema.spSettings.version, expectedVersion)))
      .returning({ id: schema.spSettings.id });
    return rows.length === 1;
  }

  feeSchedule(tx: Tx, spId: string): Promise<(typeof schema.spFeeSchedule.$inferSelect)[]> {
    return tx.select().from(schema.spFeeSchedule).where(eq(schema.spFeeSchedule.spId, spId)).orderBy(desc(schema.spFeeSchedule.validFrom));
  }

  async upsertFee(tx: Tx, scope: { firmId: string; spId: string; actorId: string | null }, validFrom: string, amount: string): Promise<string> {
    const [row] = await tx
      .insert(schema.spFeeSchedule)
      .values({ firmId: scope.firmId, spId: scope.spId, validFrom, amount, createdBy: scope.actorId, updatedBy: scope.actorId })
      .onConflictDoUpdate({ target: [schema.spFeeSchedule.spId, schema.spFeeSchedule.validFrom], set: { amount, updatedAt: new Date(), updatedBy: scope.actorId } })
      .returning({ id: schema.spFeeSchedule.id });
    return row!.id;
  }

  async feeEntry(tx: Tx, spId: string, id: string): Promise<typeof schema.spFeeSchedule.$inferSelect | undefined> {
    const [row] = await tx.select().from(schema.spFeeSchedule).where(and(eq(schema.spFeeSchedule.spId, spId), eq(schema.spFeeSchedule.id, id)));
    return row;
  }

  async updateFee(tx: Tx, scope: { spId: string; actorId: string | null }, id: string, validFrom: string, amount: string): Promise<void> {
    await tx.update(schema.spFeeSchedule).set({ validFrom, amount, updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(schema.spFeeSchedule.spId, scope.spId), eq(schema.spFeeSchedule.id, id)));
  }

  async deleteFee(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(schema.spFeeSchedule).where(and(eq(schema.spFeeSchedule.spId, spId), eq(schema.spFeeSchedule.id, id)));
  }

  /** `sp.monthly_fee` mirrors the entry in force today, so existing readers (onboarding, overview) stay correct. */
  async syncCurrentFee(tx: Tx, spId: string, today: string): Promise<void> {
    const [current] = await tx
      .select({ amount: schema.spFeeSchedule.amount })
      .from(schema.spFeeSchedule)
      .where(and(eq(schema.spFeeSchedule.spId, spId), sql`${schema.spFeeSchedule.validFrom} <= ${today}::date`))
      .orderBy(desc(schema.spFeeSchedule.validFrom))
      .limit(1);
    if (current) await tx.update(schema.sp).set({ monthlyFee: current.amount }).where(eq(schema.sp.id, spId));
  }

  // ── SP bank accounts (the statements slice's table) ─────────────────────────────────────────
  spAccounts(tx: Tx, spId: string): Promise<(typeof schema.bankAccount.$inferSelect)[]> {
    return tx.select().from(schema.bankAccount).where(eq(schema.bankAccount.spId, spId)).orderBy(desc(schema.bankAccount.isDefault), asc(schema.bankAccount.createdAt));
  }

  /** Locks the account until the end of the transaction, so an import cannot attach a statement to it while it is being deleted. */
  async lockSpAccount(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM bank_account WHERE sp_id = ${spId} AND id = ${id} FOR UPDATE`);
  }

  /**
   * What really uses the account (business 19.3): statements that are not deleted, and documents that were ever issued,
   * since their PDF prints the account. A deleted statement waiting for the purger and a draft do not count.
   */
  async spAccountUse(tx: Tx, spId: string, id: string): Promise<BankAccountUse> {
    const r = await tx.execute(sql`
      SELECT (SELECT count(*)::int FROM statement WHERE sp_id = ${spId} AND bank_account_id = ${id} AND status <> 'DELETED') AS statements,
             (SELECT count(*)::int FROM invoice WHERE sp_id = ${spId} AND payment_account_id = ${id} AND status <> 'DRAFT') AS invoices,
             ARRAY(SELECT DISTINCT account_number FROM statement WHERE sp_id = ${spId} AND bank_account_id = ${id} AND status <> 'DELETED' ORDER BY 1) AS statement_accounts`);
    return r.rows[0] as BankAccountUse;
  }

  /** Lets go of what does not count as use: deleted statements (the purger does not need the account) and drafts, which fall back to the default account. */
  async releaseSpAccount(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.execute(sql`UPDATE statement SET bank_account_id = NULL WHERE sp_id = ${spId} AND bank_account_id = ${id} AND status = 'DELETED'`);
    await tx.execute(sql`UPDATE invoice SET payment_account_id = NULL, version = version + 1, updated_at = now() WHERE sp_id = ${spId} AND payment_account_id = ${id} AND status = 'DRAFT'`);
  }

  async deleteSpAccount(tx: Tx, spId: string, id: string): Promise<void> {
    await tx.delete(schema.bankAccount).where(and(eq(schema.bankAccount.spId, spId), eq(schema.bankAccount.id, id)));
  }

  async spAccount(tx: Tx, spId: string, id: string): Promise<typeof schema.bankAccount.$inferSelect | undefined> {
    const [row] = await tx.select().from(schema.bankAccount).where(and(eq(schema.bankAccount.spId, spId), eq(schema.bankAccount.id, id)));
    return row;
  }

  /** Same account number or same IBAN in the same currency as another account of the SP (business 11.7). */
  async spAccountTaken(tx: Tx, spId: string, key: { number: string | null; iban: string | null }, currency: string, exceptId?: string): Promise<boolean> {
    const a = schema.bankAccount;
    const same = or(key.number ? eq(a.accountNumber, key.number) : undefined, key.iban ? eq(a.iban, key.iban) : undefined);
    if (!same) return false;
    const rows = await tx.select({ id: a.id }).from(a).where(and(eq(a.spId, spId), same, eq(a.currency, currency), exceptId ? ne(a.id, exceptId) : undefined));
    return rows.length > 0;
  }

  async clearSpDefault(tx: Tx, spId: string): Promise<void> {
    await tx.update(schema.bankAccount).set({ isDefault: false }).where(and(eq(schema.bankAccount.spId, spId), eq(schema.bankAccount.isDefault, true)));
  }

  async insertSpAccount(tx: Tx, values: typeof schema.bankAccount.$inferInsert): Promise<string> {
    const [row] = await tx.insert(schema.bankAccount).values(values).returning({ id: schema.bankAccount.id });
    return row!.id;
  }

  async updateSpAccount(tx: Tx, spId: string, id: string, expectedVersion: number, actorId: string | null, values: Partial<typeof schema.bankAccount.$inferInsert>): Promise<boolean> {
    const rows = await tx
      .update(schema.bankAccount)
      .set({ ...values, version: sql`${schema.bankAccount.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(schema.bankAccount.id, id), eq(schema.bankAccount.spId, spId), eq(schema.bankAccount.version, expectedVersion)))
      .returning({ id: schema.bankAccount.id });
    return rows.length === 1;
  }
}
