import { and, eq, schema, type Database, type Tx } from '@sp/db';
import { AppError, type Context, type Role } from '@sp/contracts';

/** Everything a user may work as: firm memberships and the SP they own (tech spec 04 §4.1). */
export async function loadContexts(db: Database, userId: string): Promise<Context[]> {
  return db.runAsUser(userId, async (tx) => {
    const members = await tx
      .select({ firm_id: schema.firmMember.firmId, firm_name: schema.firm.name, role: schema.firmMember.role })
      .from(schema.firmMember)
      .innerJoin(schema.firm, eq(schema.firm.id, schema.firmMember.firmId))
      .where(eq(schema.firmMember.status, 'ACTIVE'));
    const sps = await tx
      .select({ firm_id: schema.spUser.firmId, firm_name: schema.firm.name, sp_id: schema.spUser.spId })
      .from(schema.spUser)
      .innerJoin(schema.firm, eq(schema.firm.id, schema.spUser.firmId))
      .where(eq(schema.spUser.status, 'ACTIVE'));
    return [
      ...members.map((m) => ({ ...m, role: m.role as Role, sp_id: null })),
      ...sps.map((s) => ({ ...s, role: 'SP_USER' as const })),
    ];
  });
}

/**
 * Picks the context a request runs in. `x-firm-id` chooses between firms; for an SP-scoped path an SP user's own
 * context wins over a firm membership. Ambiguity is an error, never a guess.
 */
export function chooseContext(contexts: Context[], firmHeader: string | undefined, spId: string | null): Context | null {
  let pool = firmHeader ? contexts.filter((c) => c.firm_id === firmHeader) : contexts;
  if (spId) {
    const own = pool.filter((c) => c.role === 'SP_USER' && c.sp_id === spId);
    pool = own.length > 0 ? own : pool.filter((c) => c.role !== 'SP_USER');
  }
  if (pool.length === 0) return null;
  const firms = new Set(pool.map((c) => c.firm_id));
  if (firms.size > 1) throw new AppError('CONTEXT_REQUIRED');
  return pool[0]!;
}

/**
 * Step 2 of the request pipeline (tech spec 02 §2.3): the SP must exist in the firm (RLS hides other firms, and an
 * SP user's own restrictive layer hides other SPs: 404, existence is not leaked), and an ACCOUNTANT must be assigned.
 */
export async function assertSpAccess(tx: Tx, ctx: { role: Role; userId: string; firmId: string }, spId: string): Promise<void> {
  const [row] = await tx.select({ id: schema.sp.id }).from(schema.sp).where(eq(schema.sp.id, spId));
  if (!row) throw new AppError('NOT_FOUND');
  if (ctx.role === 'ACCOUNTANT') {
    const [assigned] = await tx
      .select({ id: schema.spAssignment.id })
      .from(schema.spAssignment)
      .where(and(eq(schema.spAssignment.spId, spId), eq(schema.spAssignment.userId, ctx.userId)));
    if (!assigned) throw new AppError('FORBIDDEN');
  }
}
