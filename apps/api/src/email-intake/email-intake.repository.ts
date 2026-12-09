import { Injectable } from '@nestjs/common';
import { and, asc, eq, schema, sql, type Tx } from '@sp/db';

type Intake = typeof schema.emailIntake.$inferSelect;
type Sender = typeof schema.emailSender.$inferSelect;

/** The only place that touches the email intake tables. Tenant isolation is RLS. */
@Injectable()
export class EmailIntakeRepository {
  /** The firm's row, created with the given token on first read. */
  async intake(tx: Tx, firmId: string, actorId: string | null, newToken: () => string): Promise<Intake> {
    await tx.insert(schema.emailIntake).values({ firmId, addressToken: newToken(), createdBy: actorId, updatedBy: actorId }).onConflictDoNothing({ target: schema.emailIntake.firmId });
    const [row] = await tx.select().from(schema.emailIntake).where(eq(schema.emailIntake.firmId, firmId));
    return row!;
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
