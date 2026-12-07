import { Inject, Injectable } from '@nestjs/common';
import { AppError, CREDIT_LEDGER_FIELDS, OCR_CREDITS_PER_SP_MONTH, OCR_LOW_BALANCE, OCR_PACKS, type CreditLedgerRow, type CreditsSummary, type ListInput, type ListOutput } from '@sp/contracts';
import { queryList, schema, sql, type FieldDef, type ListSpec, type Tx } from '@sp/db';
import type { ScopedContext } from '../platform/operations';
import { recordAudit } from '../platform/audit';
import { CREDIT_BILLING, type CreditBilling } from './ports';

const ledger = schema.creditLedger;
const f = (def: FieldDef): FieldDef => ({ sortable: false, filterable: true, ...def });

/** The month of Europe/Sarajevo, `YYYY-MM`: grants are made on the 1st and expire at month end (business 9.2). */
export const currentPeriod = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sarajevo', year: 'numeric', month: '2-digit' }).format(now);

const LEDGER_LIST: ListSpec = {
  idExpr: sql`credit_ledger.id`,
  defaultSort: [{ field: 'at', direction: 'desc' }],
  fields: {
    at: f({ type: 'date', pgType: 'date', expr: sql`credit_ledger.created_at`, sortable: true }),
    reason: f({ type: 'enum', pgType: 'text', expr: sql`credit_ledger.reason`, sortExpr: sql`credit_ledger.reason`, sortable: true }),
    delta: f({ type: 'number', pgType: 'integer', expr: sql`credit_ledger.delta`, sortable: true }),
  },
};
void CREDIT_LEDGER_FIELDS;

/**
 * The firm's credit ledger (business 9.2). Append-only. The monthly grant of the current period and purchased pack
 * credits are separate buckets: the grant is spent first and expires with its month, packs never expire.
 */
@Injectable()
export class CreditsService {
  constructor(@Inject(CREDIT_BILLING) private readonly billing: CreditBilling) {}

  /** Serializes the balance-changing sections of one firm; released when the transaction ends. */
  private lock(tx: Tx, firmId: string): Promise<unknown> {
    return tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`credits:${firmId}`}, 0))`);
  }

  /**
   * Lazy monthly grant: `ocr_credits_per_month × active SPs`, once per firm and period (unique index). An SP added
   * later in the month does not top it up; the billing job replaces this when it exists (tech spec 05 §5.9).
   */
  async ensureGrant(tx: Tx, firmId: string, period = currentPeriod()): Promise<void> {
    const exists = await tx.execute(sql`SELECT 1 FROM credit_ledger WHERE firm_id = ${firmId} AND reason = 'PLAN_GRANT' AND period = ${period} LIMIT 1`);
    if (exists.rows.length > 0) return;
    const n = await tx.execute(sql`SELECT count(*)::int AS n FROM sp WHERE firm_id = ${firmId} AND status = 'ACTIVE'`);
    const credits = Number((n.rows[0] as { n: number }).n) * OCR_CREDITS_PER_SP_MONTH;
    if (credits <= 0) return;
    await tx.insert(ledger).values({ firmId, delta: credits, reason: 'PLAN_GRANT', bucket: 'GRANT', period, note: period }).onConflictDoNothing();
  }

  private async buckets(tx: Tx, firmId: string, period: string): Promise<{ grantLeft: number; packLeft: number }> {
    const r = await tx.execute(sql`SELECT
      coalesce(sum(delta) FILTER (WHERE bucket = 'GRANT' AND period = ${period}), 0)::int AS grant_left,
      coalesce(sum(delta) FILTER (WHERE bucket = 'PACK'), 0)::int AS pack_left
      FROM credit_ledger WHERE firm_id = ${firmId}`);
    const row = r.rows[0] as { grant_left: number; pack_left: number };
    return { grantLeft: Math.max(0, Number(row.grant_left)), packLeft: Math.max(0, Number(row.pack_left)) };
  }

  async balance(tx: Tx, firmId: string): Promise<number> {
    await this.ensureGrant(tx, firmId);
    const b = await this.buckets(tx, firmId, currentPeriod());
    return b.grantLeft + b.packLeft;
  }

  /** Reserves `pages` credits for a document (ledger `SCAN`), grant first. Throws INSUFFICIENT_CREDITS inside the lock. */
  async spend(tx: Tx, p: { firmId: string; documentId: string; pages: number; memberId: string | null; spId: string }): Promise<{ balance: number }> {
    await this.lock(tx, p.firmId);
    await this.ensureGrant(tx, p.firmId);
    const period = currentPeriod();
    const b = await this.buckets(tx, p.firmId, period);
    if (b.grantLeft + b.packLeft < p.pages) throw new AppError('INSUFFICIENT_CREDITS', { needed: p.pages, balance: b.grantLeft + b.packLeft });
    const fromGrant = Math.min(p.pages, b.grantLeft);
    const rows = [
      ...(fromGrant > 0 ? [{ delta: -fromGrant, bucket: 'GRANT', period }] : []),
      ...(p.pages - fromGrant > 0 ? [{ delta: -(p.pages - fromGrant), bucket: 'PACK', period: null }] : []),
    ];
    await tx.insert(ledger).values(rows.map((r) => ({
      firmId: p.firmId, delta: r.delta, reason: 'SCAN', bucket: r.bucket, period: r.period, documentId: p.documentId, memberId: p.memberId, spRef: p.spId,
    })));
    return { balance: b.grantLeft + b.packLeft - p.pages };
  }

  /** Gives back what a document's SCAN rows took, once (AC-9.2: SCAN -2 then REFUND +2). Expired grant credits stay expired. */
  async refund(tx: Tx, firmId: string, documentId: string): Promise<number> {
    await this.lock(tx, firmId);
    const done = await tx.execute(sql`SELECT 1 FROM credit_ledger WHERE document_id = ${documentId} AND reason = 'REFUND' LIMIT 1`);
    if (done.rows.length > 0) return 0;
    const scans = await tx.execute(sql`SELECT delta, bucket, period, member_id AS "memberId", sp_ref AS "spRef" FROM credit_ledger WHERE document_id = ${documentId} AND reason = 'SCAN'`);
    const rows = scans.rows as { delta: number; bucket: 'GRANT' | 'PACK'; period: string | null; memberId: string | null; spRef: string | null }[];
    if (rows.length === 0) return 0;
    await tx.insert(ledger).values(rows.map((r) => ({
      firmId, delta: -Number(r.delta), reason: 'REFUND', bucket: r.bucket, period: r.period, documentId, memberId: r.memberId, spRef: r.spRef,
    })));
    return rows.reduce((s, r) => s - Number(r.delta), 0);
  }

  async summary(tx: Tx, firmId: string): Promise<CreditsSummary> {
    await this.ensureGrant(tx, firmId);
    const period = currentPeriod();
    const b = await this.buckets(tx, firmId, period);
    const grant = await tx.execute(sql`SELECT coalesce(sum(delta), 0)::int AS n FROM credit_ledger WHERE firm_id = ${firmId} AND reason = 'PLAN_GRANT' AND period = ${period}`);
    const used = await tx.execute(sql`SELECT
        coalesce(sum(-delta) FILTER (WHERE reason IN ('SCAN','REFUND')), 0)::int AS n FROM credit_ledger
        WHERE firm_id = ${firmId} AND reason IN ('SCAN','REFUND') AND to_char(created_at AT TIME ZONE 'Europe/Sarajevo', 'YYYY-MM') = ${period}`);
    const byMember = await tx.execute(sql`SELECT coalesce(u.name, '') AS member, sum(-l.delta)::int AS credits
        FROM credit_ledger l LEFT JOIN "user" u ON u.id = l.member_id
        WHERE l.firm_id = ${firmId} AND l.reason IN ('SCAN','REFUND') AND to_char(l.created_at AT TIME ZONE 'Europe/Sarajevo', 'YYYY-MM') = ${period}
        GROUP BY u.name HAVING sum(-l.delta) <> 0 ORDER BY credits DESC`);
    const bySp = await tx.execute(sql`SELECT coalesce(s.name, '') AS sp, sum(-l.delta)::int AS credits
        FROM credit_ledger l LEFT JOIN sp s ON s.id = l.sp_ref
        WHERE l.firm_id = ${firmId} AND l.reason IN ('SCAN','REFUND') AND to_char(l.created_at AT TIME ZONE 'Europe/Sarajevo', 'YYYY-MM') = ${period}
        GROUP BY s.name HAVING sum(-l.delta) <> 0 ORDER BY credits DESC`);
    return {
      balance: b.grantLeft + b.packLeft, period, grant: Number((grant.rows[0] as { n: number }).n), grant_left: b.grantLeft, pack_left: b.packLeft,
      used_this_month: Number((used.rows[0] as { n: number }).n),
      used_by_member: (byMember.rows as { member: string; credits: number }[]).map((r) => ({ member: r.member, credits: Number(r.credits) })),
      used_by_sp: (bySp.rows as { sp: string; credits: number }[]).map((r) => ({ sp: r.sp, credits: Number(r.credits) })),
      low_threshold: OCR_LOW_BALANCE, packs: OCR_PACKS.map((p) => ({ ...p })),
    };
  }

  list(tx: Tx, input: ListInput): Promise<ListOutput<CreditLedgerRow>> {
    return queryList(tx, LEDGER_LIST, input, {
      select: sql`credit_ledger.id, credit_ledger.created_at, credit_ledger.delta, credit_ledger.reason, credit_ledger.bucket, credit_ledger.document_id, credit_ledger.note,
        (SELECT name FROM "user" u WHERE u.id = credit_ledger.member_id) AS member, (SELECT name FROM sp WHERE sp.id = credit_ledger.sp_ref) AS sp_name`,
      from: sql`FROM credit_ledger`,
      where: sql`true`,
      mapRow: (r) => ({
        id: String(r['id']), at: new Date(r['created_at'] as string).toISOString(), delta: Number(r['delta']), reason: r['reason'] as CreditLedgerRow['reason'],
        bucket: r['bucket'] as CreditLedgerRow['bucket'], document_id: r['document_id'] ? String(r['document_id']) : null,
        member: r['member'] ? String(r['member']) : null, sp_name: r['sp_name'] ? String(r['sp_name']) : null, note: r['note'] ? String(r['note']) : null,
      }),
    });
  }

  /** OWNER buys a pack: billing charges, then the credits land in the never-expiring bucket (business 9.2). */
  async buyPack(ctx: ScopedContext, packId: string): Promise<CreditsSummary> {
    const pack = OCR_PACKS.find((p) => p.id === packId);
    if (!pack) throw new AppError('VALIDATION_FAILED');
    const { reference } = await this.billing.charge({ firmId: ctx.firmId, packId, credits: pack.credits });
    await this.lock(ctx.tx, ctx.firmId);
    await ctx.tx.insert(ledger).values({ firmId: ctx.firmId, delta: pack.credits, reason: 'PURCHASE', bucket: 'PACK', memberId: ctx.actor.id, note: `${packId}:${reference}` });
    await recordAudit(ctx.tx, ctx, { action: 'credits.purchased', entity: 'credit_ledger', entityId: ctx.firmId, after: { pack: packId, credits: pack.credits } });
    return this.summary(ctx.tx, ctx.firmId);
  }
}
