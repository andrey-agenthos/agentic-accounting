import { Injectable } from '@nestjs/common';
import { and, asc, eq, schema, sql, type Tx } from '@sp/db';

type Intake = typeof schema.emailIntake.$inferSelect;
type Sender = typeof schema.emailSender.$inferSelect;

/** The only place that touches the email intake tables. Tenant isolation is RLS. */
@Injectable()
export class EmailIntakeRepository {
  /**
   * The firm's row. On the first read it is created with the first free alias of `candidates` (the alias is unique across firms,
   * and RLS hides other firms' rows, so a taken alias shows only as a conflict on insert).
   */
  async intake(tx: Tx, firmId: string, actorId: string | null, candidates: Iterable<string>): Promise<Intake> {
    const find = async () => (await tx.select().from(schema.emailIntake).where(eq(schema.emailIntake.firmId, firmId)))[0];
    const existing = await find();
    if (existing) return existing;
    for (const alias of candidates) {
      const rows = await tx.insert(schema.emailIntake).values({ firmId, alias, createdBy: actorId, updatedBy: actorId }).onConflictDoNothing().returning({ id: schema.emailIntake.id });
      if (rows.length > 0 || (await find())) return (await find())!;
    }
    throw new Error('No free email alias');
  }

  /** False when another firm already has the alias. A savepoint keeps the unique violation from aborting the request's transaction. */
  async setAlias(tx: Tx, firmId: string, actorId: string | null, alias: string): Promise<boolean> {
    try {
      await tx.transaction(async (sp) => {
        await sp
          .update(schema.emailIntake)
          .set({ alias, syncState: 'PENDING', syncError: null, syncedAt: null, version: sql`${schema.emailIntake.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
          .where(eq(schema.emailIntake.firmId, firmId));
      });
      return true;
    } catch (e) {
      const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
      if (code === '23505') return false;
      throw e;
    }
  }

  async update(tx: Tx, firmId: string, actorId: string | null, values: Partial<typeof schema.emailIntake.$inferInsert>): Promise<void> {
    await tx
      .update(schema.emailIntake)
      .set({ ...values, version: sql`${schema.emailIntake.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(schema.emailIntake.firmId, firmId));
  }

  async senders(tx: Tx): Promise<(Sender & { spName: string | null })[]> {
    const rows = await tx
      .select({ s: schema.emailSender, spName: schema.sp.name })
      .from(schema.emailSender)
      .leftJoin(schema.sp, eq(schema.sp.id, schema.emailSender.spId))
      .orderBy(asc(schema.emailSender.kind), asc(schema.emailSender.value));
    return rows.map((r) => ({ ...r.s, spName: r.spName }));
  }

  async senderExists(tx: Tx, kind: string, value: string): Promise<boolean> {
    const rows = await tx.select({ id: schema.emailSender.id }).from(schema.emailSender).where(and(eq(schema.emailSender.kind, kind), eq(schema.emailSender.value, value)));
    return rows.length > 0;
  }

  async spExists(tx: Tx, spId: string): Promise<boolean> {
    const rows = await tx.select({ id: schema.sp.id }).from(schema.sp).where(eq(schema.sp.id, spId));
    return rows.length > 0;
  }

  async insertSender(tx: Tx, firmId: string, actorId: string | null, v: { kind: string; value: string; spId: string | null }): Promise<string> {
    const [row] = await tx.insert(schema.emailSender).values({ firmId, kind: v.kind, value: v.value, spId: v.spId, createdBy: actorId, updatedBy: actorId }).returning({ id: schema.emailSender.id });
    return row!.id;
  }

  async sender(tx: Tx, id: string): Promise<Sender | undefined> {
    const [row] = await tx.select().from(schema.emailSender).where(eq(schema.emailSender.id, id));
    return row;
  }

  async deleteSender(tx: Tx, id: string): Promise<void> {
    await tx.delete(schema.emailSender).where(eq(schema.emailSender.id, id));
  }

  async firmName(tx: Tx, firmId: string): Promise<string> {
    const [row] = await tx.select({ name: schema.firm.name }).from(schema.firm).where(eq(schema.firm.id, firmId));
    return row!.name;
  }
}
