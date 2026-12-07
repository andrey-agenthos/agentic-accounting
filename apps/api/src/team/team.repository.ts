import { Injectable } from '@nestjs/common';
import { and, eq, inArray, ne, schema, sql, type Tx } from '@sp/db';
import type { MemberRole, TeamRow } from '@sp/contracts';

const m = schema.firmMember;
type MemberStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

type MemberRecord = {
  id: string; userId: string; role: MemberRole; status: MemberStatus; version: number; name: string; email: string; assignedCount: number;
};

const toMemberRow = (r: MemberRecord): TeamRow => ({
  id: r.id, kind: 'MEMBER', user_id: r.userId, name: r.name, email: r.email, role: r.role, status: r.status,
  assigned_count: r.assignedCount, expires_at: null, version: r.version,
});

export const toInvitationRow = (r: typeof schema.invitation.$inferSelect): TeamRow => ({
  id: r.id, kind: 'INVITATION', user_id: null, name: null, email: r.email, role: r.role as MemberRole, status: 'INVITED',
  assigned_count: 0, expires_at: r.expiresAt.toISOString(), version: r.version,
});

/** The only place that touches `firm_member` and the assignment table (tech spec 02 §2.1). RLS isolates the firm. */
@Injectable()
export class TeamRepository {
  private memberQuery(tx: Tx) {
    return tx
      .select({
        id: m.id, userId: m.userId, role: m.role, status: m.status, version: m.version, name: schema.user.name, email: schema.user.email,
        assignedCount: sql<number>`(SELECT count(*)::int FROM sp_assignment a WHERE a.user_id = ${m.userId} AND a.firm_id = ${m.firmId})`,
      })
      .from(m)
      .innerJoin(schema.user, eq(schema.user.id, m.userId));
  }

  async list(tx: Tx): Promise<TeamRow[]> {
    const members = await this.memberQuery(tx).orderBy(schema.user.name);
    const invites = await tx.select().from(schema.invitation)
      .where(and(eq(schema.invitation.kind, 'MEMBER'), eq(schema.invitation.status, 'PENDING')))
      .orderBy(schema.invitation.email);
    return [...members.map((r) => toMemberRow(r as MemberRecord)), ...invites.map(toInvitationRow)];
  }

  async find(tx: Tx, id: string): Promise<TeamRow | undefined> {
    const [r] = await this.memberQuery(tx).where(eq(m.id, id));
    return r ? toMemberRow(r as MemberRecord) : undefined;
  }

  async existsByEmail(tx: Tx, email: string): Promise<boolean> {
    const [r] = await tx.select({ id: m.id }).from(m)
      .innerJoin(schema.user, eq(schema.user.id, m.userId))
      .where(sql`lower(${schema.user.email}) = ${email}`);
    return !!r;
  }

  /** Active owners other than `exceptId`: the last one cannot be demoted, disabled or removed (R-1.4.1). */
  async otherActiveOwners(tx: Tx, exceptId: string): Promise<number> {
    const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(m)
      .where(and(eq(m.role, 'OWNER'), eq(m.status, 'ACTIVE'), ne(m.id, exceptId)));
    return r?.n ?? 0;
  }

  async update(tx: Tx, id: string, expectedVersion: number, actorId: string, values: { role?: MemberRole; status?: MemberStatus }): Promise<boolean> {
    const rows = await tx.update(m)
      .set({ ...values, version: sql`${m.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(m.id, id), eq(m.version, expectedVersion)))
      .returning({ id: m.id });
    return rows.length === 1;
  }

  async remove(tx: Tx, id: string): Promise<void> {
    await tx.delete(m).where(eq(m.id, id));
  }

  /** Whether the user did anything in the firm besides joining (then they are disabled, never removed). */
  async hasActed(tx: Tx, userId: string): Promise<boolean> {
    const [r] = await tx.select({ id: schema.auditEvent.id }).from(schema.auditEvent)
      .where(and(eq(schema.auditEvent.actorId, userId), ne(schema.auditEvent.action, 'member.joined')))
      .limit(1);
    return !!r;
  }

  async unassignAll(tx: Tx, userId: string): Promise<void> {
    await tx.delete(schema.spAssignment).where(eq(schema.spAssignment.userId, userId));
  }

  async countSps(tx: Tx, spIds: string[]): Promise<number> {
    if (spIds.length === 0) return 0;
    const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.sp).where(inArray(schema.sp.id, spIds));
    return r?.n ?? 0;
  }

  async assign(tx: Tx, scope: { firmId: string; actorId: string }, userId: string, spIds: string[]): Promise<void> {
    if (spIds.length === 0) return;
    await tx.insert(schema.spAssignment)
      .values(spIds.map((spId) => ({ firmId: scope.firmId, spId, userId, createdBy: scope.actorId, updatedBy: scope.actorId })))
      .onConflictDoNothing();
  }

  async unassign(tx: Tx, userId: string, spIds: string[]): Promise<void> {
    if (spIds.length === 0) return;
    await tx.delete(schema.spAssignment).where(and(eq(schema.spAssignment.userId, userId), inArray(schema.spAssignment.spId, spIds)));
  }
}
