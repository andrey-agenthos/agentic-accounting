import { Injectable } from '@nestjs/common';
import { and, eq, ne, queryList, schema, sql, type FieldDef, type ListSpec, type SQL, type Tx } from '@sp/db';
import {
  booksFor, missingSpFields, type ListInput, type ListOutput, type PdvStatus, type Role, type SpRegimePeriod, type SpRow, type SpUserInfo, type SpUserState, type TaxRegime,
} from '@sp/contracts';

const sp = schema.sp;
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

/** One SP user per SP: the login (`su`) wins over a pending invitation (`inv`). */
const USER_STATE = sql`CASE WHEN su.status = 'ACTIVE' THEN 'ACTIVE' WHEN su.status = 'DISABLED' THEN 'DISABLED' WHEN inv.email IS NOT NULL THEN 'INVITED' ELSE 'NOT_INVITED' END`;
const UNASSIGNED = sql`NOT EXISTS (SELECT 1 FROM sp_assignment a WHERE a.sp_id = sp.id)`;

const FROM = sql`FROM sp
  LEFT JOIN sp_user su ON su.sp_id = sp.id
  LEFT JOIN "user" su_u ON su_u.id = su.user_id
  LEFT JOIN LATERAL (
    SELECT i.email, i.expires_at FROM invitation i
    WHERE i.sp_id = sp.id AND i.kind = 'SP_USER' AND i.status = 'PENDING' ORDER BY i.created_at DESC LIMIT 1
  ) inv ON true`;

const COLUMNS = sql`sp.id, sp.name, sp.status, sp.jib, sp.activity_code, sp.activity_type, sp.registration_date::text AS registration_date,
  sp.municipality, sp.municipality_id, sp.address, sp.city, sp.postal_code, sp.small_entrepreneur, sp.owner_name,
  (sp.jmbg IS NOT NULL) AS has_jmbg, right(sp.jmbg, 4) AS jmbg_tail,
  sp.contact_email, sp.second_email, sp.phone, sp.home_address, sp.monthly_fee::text AS monthly_fee, sp.tax_regime, sp.pdv_status, sp.pdv_number,
  (SELECT rp.valid_from::text FROM sp_regime_period rp WHERE rp.sp_id = sp.id AND rp.pdv_status = 'IN_PDV' AND sp.pdv_status = 'IN_PDV' ORDER BY rp.valid_from DESC LIMIT 1) AS pdv_from,
  CASE WHEN extract(year FROM sp.over_limit_since) = extract(year FROM (now() AT TIME ZONE 'Europe/Sarajevo')) THEN sp.over_limit_since::text END AS over_limit_since, sp.version,
  ${USER_STATE} AS user_state, coalesce(su_u.email, inv.email) AS user_email, inv.expires_at AS invitation_expires_at,
  coalesce((SELECT json_agg(json_build_object('user_id', a.user_id, 'name', au.name) ORDER BY au.name)
            FROM sp_assignment a JOIN "user" au ON au.id = a.user_id WHERE a.sp_id = sp.id), '[]'::json) AS assignees`;

const SP_LIST: ListSpec = {
  idExpr: sql`sp.id`,
  searchExpr: sql`f_unaccent(lower(sp.name || ' ' || coalesce(sp.jib, '') || ' ' || sp.owner_name || ' ' || coalesce(sp.contact_email, '')))`,
  defaultSort: [{ field: 'name', direction: 'asc' }],
  fields: {
    name: f({ type: 'text', pgType: 'text', expr: sql`sp.name`, sortExpr: sql`lower(sp.name) COLLATE sp_text`, sortable: true }),
    status: f({ type: 'enum', pgType: 'text', expr: sql`sp.status`, sortExpr: sql`sp.status`, sortable: true }),
    jib: f({ type: 'text', pgType: 'text', expr: sql`sp.jib` }),
    municipality: f({ type: 'text', pgType: 'text', expr: sql`sp.municipality`, sortExpr: sql`coalesce(lower(sp.municipality), '') COLLATE sp_text`, sortable: true }),
    owner_name: f({ type: 'text', pgType: 'text', expr: sql`sp.owner_name`, sortExpr: sql`lower(sp.owner_name) COLLATE sp_text`, sortable: true }),
    user_state: f({ type: 'enum', pgType: 'text', expr: USER_STATE, sortExpr: USER_STATE, sortable: true }),
    unassigned: f({ type: 'boolean', pgType: 'boolean', expr: UNASSIGNED }),
    tax_regime: f({ type: 'enum', pgType: 'text', expr: sql`sp.tax_regime`, sortExpr: sql`sp.tax_regime`, sortable: true }),
    pdv_status: f({ type: 'enum', pgType: 'text', expr: sql`sp.pdv_status`, sortExpr: sql`sp.pdv_status`, sortable: true }),
  },
};

type Raw = Record<string, unknown>;
const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export function toUserInfo(r: Raw): SpUserInfo {
  const exp = r['invitation_expires_at'];
  return {
    state: r['user_state'] as SpUserState,
    email: str(r['user_email']),
    expires_at: exp && r['user_state'] === 'INVITED' ? new Date(exp as string | Date).toISOString() : null,
  };
}

export function toRow(r: Raw): SpRow {
  const base = {
    name: String(r['name']), jib: str(r['jib']), activity_code: str(r['activity_code']), activity_type: str(r['activity_type']),
    registration_date: str(r['registration_date']), municipality: str(r['municipality']), address: str(r['address']),
    city: str(r['city']), tax_regime: str(r['tax_regime']), owner_name: String(r['owner_name']),
    has_jmbg: Boolean(r['has_jmbg']), contact_email: str(r['contact_email']),
  };
  return {
    id: String(r['id']),
    name: base.name,
    status: r['status'] as SpRow['status'],
    jib: base.jib,
    activity_code: base.activity_code,
    activity_type: base.activity_type as SpRow['activity_type'],
    registration_date: base.registration_date,
    municipality: base.municipality,
    municipality_id: str(r['municipality_id']),
    address: base.address,
    city: base.city,
    postal_code: str(r['postal_code']),
    small_entrepreneur: r['tax_regime'] === 'SMALL_LUMP_SUM',
    owner_name: base.owner_name,
    jmbg_masked: base.has_jmbg ? `${'•'.repeat(9)}${String(r['jmbg_tail'])}` : null,
    contact_email: base.contact_email,
    second_email: str(r['second_email']),
    phone: str(r['phone']),
    home_address: str(r['home_address']),
    monthly_fee: str(r['monthly_fee']),
    tax_regime: r['tax_regime'] as TaxRegime,
    pdv_status: r['pdv_status'] as PdvStatus,
    pdv_number: str(r['pdv_number']),
    pdv_from: str(r['pdv_from']),
    books: [...booksFor({ tax_regime: r['tax_regime'] as TaxRegime })],
    over_limit_since: str(r['over_limit_since']),
    user: toUserInfo(r),
    assignees: r['assignees'] as SpRow['assignees'],
    missing: missingSpFields(base),
    version: Number(r['version']),
  };
}

export type SpWrite = Partial<Omit<typeof sp.$inferInsert, 'id' | 'firmId' | 'version' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'>>;

/** The only place that touches the `sp`, `sp_user` and assignment tables for this slice (tech spec 02 §2.1). */
@Injectable()
export class SpsRepository {
  /** An ACCOUNTANT sees assigned SPs only; an OWNER sees all; RLS already narrows an SP user to their own. */
  list(tx: Tx, viewer: { role: Role; userId: string }, input: ListInput): Promise<ListOutput<SpRow>> {
    const where: SQL | undefined = viewer.role === 'ACCOUNTANT'
      ? sql`sp.id IN (SELECT sp_id FROM sp_assignment WHERE user_id = ${viewer.userId})`
      : undefined;
    return queryList(tx, SP_LIST, input, { select: COLUMNS, from: FROM, ...(where ? { where } : {}), mapRow: toRow });
  }

  async find(tx: Tx, id: string): Promise<SpRow | undefined> {
    const r = await tx.execute(sql`SELECT ${COLUMNS} ${FROM} WHERE sp.id = ${id}`);
    return r.rows[0] ? toRow(r.rows[0] as Raw) : undefined;
  }

  async userInfo(tx: Tx, id: string): Promise<SpUserInfo> {
    const r = await tx.execute(sql`SELECT ${USER_STATE} AS user_state, coalesce(su_u.email, inv.email) AS user_email, inv.expires_at AS invitation_expires_at ${FROM} WHERE sp.id = ${id}`);
    return toUserInfo(r.rows[0] as Raw);
  }

  async insert(tx: Tx, scope: { firmId: string; actorId: string }, values: SpWrite & { name: string }): Promise<string> {
    const [row] = await tx
      .insert(sp)
      .values({ ownerName: '', ...values, firmId: scope.firmId, status: 'DRAFT', createdBy: scope.actorId, updatedBy: scope.actorId })
      .returning({ id: sp.id });
    return row!.id;
  }

  /** The dated history of the two flags (business 26.1, R-26.1.2), oldest first. */
  async periods(tx: Tx, spId: string): Promise<SpRegimePeriod[]> {
    const r = await tx.execute(sql`SELECT tax_regime, pdv_status, pdv_number, valid_from::text AS valid_from, valid_to::text AS valid_to
      FROM sp_regime_period WHERE sp_id = ${spId} ORDER BY valid_from`);
    return (r.rows as Raw[]).map((x) => ({
      tax_regime: x['tax_regime'] as TaxRegime, pdv_status: x['pdv_status'] as PdvStatus, pdv_number: str(x['pdv_number']),
      valid_from: String(x['valid_from']), valid_to: str(x['valid_to']),
    }));
  }

  /** Replaces the whole history: used while the SP is a draft, where the wizard fields are the history. */
  async replacePeriods(tx: Tx, scope: { firmId: string; actorId: string }, spId: string, rows: Omit<SpRegimePeriod, 'valid_to'>[]): Promise<void> {
    await tx.delete(schema.spRegimePeriod).where(eq(schema.spRegimePeriod.spId, spId));
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const next = rows[i + 1];
      await tx.insert(schema.spRegimePeriod).values({
        firmId: scope.firmId, spId, taxRegime: row.tax_regime, pdvStatus: row.pdv_status, pdvNumber: row.pdv_number,
        validFrom: row.valid_from, validTo: next ? dayBefore(next.valid_from) : null, createdBy: scope.actorId, updatedBy: scope.actorId,
      });
    }
  }

  /** A dated change (R-26.1.2): the open row ends the day before; a change on the open row's own first day replaces it. */
  async addPeriod(tx: Tx, scope: { firmId: string; actorId: string }, spId: string, row: Omit<SpRegimePeriod, 'valid_to'>): Promise<void> {
    const P = schema.spRegimePeriod;
    await tx.delete(P).where(and(eq(P.spId, spId), sql`${P.validFrom} >= ${row.valid_from}::date`));
    await tx.update(P).set({ validTo: dayBefore(row.valid_from), updatedAt: new Date(), updatedBy: scope.actorId })
      .where(and(eq(P.spId, spId), sql`(${P.validTo} IS NULL OR ${P.validTo} >= ${row.valid_from}::date)`));
    await tx.insert(P).values({
      firmId: scope.firmId, spId, taxRegime: row.tax_regime, pdvStatus: row.pdv_status, pdvNumber: row.pdv_number,
      validFrom: row.valid_from, validTo: null, createdBy: scope.actorId, updatedBy: scope.actorId,
    });
  }

  /** Optimistic concurrency (tech spec 02 §2.5): false when the version no longer matches. */
  async update(tx: Tx, id: string, expectedVersion: number, actorId: string, values: SpWrite): Promise<boolean> {
    const rows = await tx
      .update(sp)
      .set({ ...values, version: sql`${sp.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(and(eq(sp.id, id), eq(sp.version, expectedVersion)))
      .returning({ id: sp.id });
    return rows.length === 1;
  }

  async findByJib(tx: Tx, jib: string, excludeId?: string): Promise<{ id: string; name: string } | undefined> {
    const [row] = await tx.select({ id: sp.id, name: sp.name }).from(sp).where(and(eq(sp.jib, jib), excludeId ? ne(sp.id, excludeId) : undefined)).limit(1);
    return row;
  }

  async isAssigned(tx: Tx, spId: string, userId: string): Promise<boolean> {
    const [row] = await tx.select({ id: schema.spAssignment.id }).from(schema.spAssignment)
      .where(and(eq(schema.spAssignment.spId, spId), eq(schema.spAssignment.userId, userId)));
    return !!row;
  }

  async assign(tx: Tx, scope: { firmId: string; actorId: string }, spId: string, userId: string): Promise<void> {
    await tx.insert(schema.spAssignment).values({ firmId: scope.firmId, spId, userId, createdBy: scope.actorId, updatedBy: scope.actorId }).onConflictDoNothing();
  }

  async removeDraft(tx: Tx, id: string): Promise<void> {
    await tx.delete(schema.spRegimePeriod).where(eq(schema.spRegimePeriod.spId, id));
    await tx.delete(schema.spAssignment).where(eq(schema.spAssignment.spId, id));
    await tx.delete(schema.invitation).where(eq(schema.invitation.spId, id));
    await tx.delete(sp).where(eq(sp.id, id));
  }

  // ── SP user (the SP owner's login) ──
  async findSpUser(tx: Tx, spId: string): Promise<typeof schema.spUser.$inferSelect | undefined> {
    const [row] = await tx.select().from(schema.spUser).where(eq(schema.spUser.spId, spId));
    return row;
  }

  async setSpUserStatus(tx: Tx, id: string, status: 'ACTIVE' | 'DISABLED', actorId: string): Promise<void> {
    await tx.update(schema.spUser)
      .set({ status, version: sql`${schema.spUser.version} + 1`, updatedAt: new Date(), updatedBy: actorId })
      .where(eq(schema.spUser.id, id));
  }

  /** Ends every session of the user at once (R-1.4.6). Better Auth's session table is global. */
  async endSessions(tx: Tx, userId: string): Promise<void> {
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
  }
}
