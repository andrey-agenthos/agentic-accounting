import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { schema } from './index';
import { startTestDatabase, type TestDatabase } from './testing';
import { newId } from './schema/common';

const { firm, sp, customer, firmMember, spUser, user, auditEvent } = schema;

let t: TestDatabase;
const A = { firm: newId(), sp1: newId(), sp2: newId() };
const B = { firm: newId(), sp1: newId() };
const userA = newId();

const cust = (firmId: string, spId: string, name: string) => ({
  firmId, spId, name, nameKey: name.toLowerCase(), country: 'BA', type: 'DOMESTIC_COMPANY', documentLanguage: 'ba', numberFormat: 'BA',
});

beforeAll(async () => {
  t = await startTestDatabase();
  await t.db.runCrossFirm('test arrange', async (tx) => {
    await tx.insert(firm).values([{ id: A.firm, name: 'Biro A' }, { id: B.firm, name: 'Biro B' }]);
    await tx.insert(sp).values([
      { id: A.sp1, firmId: A.firm, name: 'SP A1', ownerName: 'o' },
      { id: A.sp2, firmId: A.firm, name: 'SP A2', ownerName: 'o' },
      { id: B.sp1, firmId: B.firm, name: 'SP B1', ownerName: 'o' },
    ]);
    await tx.insert(customer).values([cust(A.firm, A.sp1, 'a1'), cust(A.firm, A.sp2, 'a2'), cust(B.firm, B.sp1, 'b1')]);
    await tx.insert(user).values({ id: userA, name: 'U', email: 'u@example.com' });
    await tx.insert(firmMember).values({ firmId: A.firm, userId: userA, role: 'OWNER' });
    await tx.insert(spUser).values({ firmId: A.firm, spId: A.sp1, userId: userA });
  });
});
afterAll(async () => { await t.stop(); });

const names = (tx: Parameters<Parameters<typeof t.db.runInScope>[1]>[0]) => tx.select({ n: customer.name }).from(customer).orderBy(customer.name);

describe('catalog', () => {
  it('every table with firm_id has forced RLS, the firm policy, and SP tables the restrictive policy and composite FK', async () => {
    const c = new Client({ connectionString: t.adminUrl });
    await c.connect();
    const tables = (await c.query(`
      SELECT cl.relname, cl.relrowsecurity, cl.relforcerowsecurity,
        EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_name = cl.relname AND k.column_name = 'sp_id') AS has_sp,
        EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_name = cl.relname AND k.column_name = 'firm_id') AS has_firm,
        ARRAY(SELECT polname FROM pg_policy p WHERE p.polrelid = cl.oid) AS policies,
        EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = cl.oid AND k.contype = 'f' AND array_length(k.conkey, 1) = 2) AS composite_fk
      FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relkind = 'r'`)).rows;
    await c.end();
    const tenant = tables.filter((r) => r.has_firm || r.relname === 'firm');
    expect(tenant.map((r) => r.relname).sort()).toEqual(['audit_chain_head', 'audit_event', 'bank_account', 'billing_event', 'billing_invoice', 'book_counter', 'credit_ledger', 'customer', 'data_export', 'document', 'email_intake', 'email_message', 'email_sender', 'expense', 'expense_category', 'fee_schedule', 'firm', 'firm_bank_account', 'firm_member', 'firm_settings', 'fixed_asset', 'fixed_asset_entry', 'generated_document', 'income_entry', 'invitation', 'invoice', 'invoice_email', 'invoice_line', 'invoice_payment', 'kpo_opening_item', 'match_ai_call', 'match_effect', 'match_rule', 'month_filing', 'notification', 'notification_preference', 'obligation', 'obligation_email', 'obligation_payment', 'sp', 'sp_assignment', 'sp_fee_schedule', 'sp_lifecycle_event', 'sp_regime_period', 'sp_settings', 'sp_tax_advance', 'sp_user', 'statement', 'statement_line', 'statement_upload', 'subscription', 'supplier_invoice', 'tax_obligation', 'tax_obligation_payment', 'vat_adjustment']);
    for (const r of tenant) {
      expect(r.relrowsecurity, `${r.relname} rls`).toBe(true);
      expect(r.relforcerowsecurity, `${r.relname} force`).toBe(true);
      expect(r.policies, `${r.relname} policies`).toContain('firm_isolation');
      if (r.has_sp) expect(r.policies, `${r.relname} sp`).toContain('sp_restriction');
      if (r.has_sp && r.relname !== 'audit_event') expect(r.composite_fk, `${r.relname} composite fk`).toBe(true);
    }
  });
});

describe('isolation', () => {
  it('a firm session sees only its own rows', async () => {
    const a = await t.db.runInScope({ firmId: A.firm, actor: { type: 'member', id: userA } }, names);
    expect(a.map((r) => r.n)).toEqual(['a1', 'a2']);
    const b = await t.db.runInScope({ firmId: B.firm, actor: { type: 'member', id: userA } }, names);
    expect(b.map((r) => r.n)).toEqual(['b1']);
  });

  it('an sp_user session sees only its SP', async () => {
    const rows = await t.db.runInScope({ firmId: A.firm, spId: A.sp1, actor: { type: 'sp_user', id: userA } }, async (tx) => ({
      customers: (await names(tx)).map((r) => r.n),
      sps: (await tx.select({ n: sp.name }).from(sp)).map((r) => r.n),
      members: await tx.select().from(firmMember),
    }));
    expect(rows.customers).toEqual(['a1']);
    expect(rows.sps).toEqual(['SP A1']);
    expect(rows.members).toEqual([]);
  });

  it('no context means no rows, and a reused connection does not leak the previous context', async () => {
    await t.db.runInScope({ firmId: A.firm, actor: { type: 'member', id: userA } }, names);
    const rows = await t.db.runAsUser(newId(), (tx) => tx.select().from(customer));
    expect(rows).toEqual([]);
  });

  it('cannot write a row for another firm, or point an SP child at another firm (composite FK)', async () => {
    const scope = { firmId: A.firm, actor: { type: 'member', id: userA } } as const;
    await expect(t.db.runInScope(scope, (tx) => tx.insert(customer).values(cust(B.firm, B.sp1, 'x')))).rejects.toThrow();
    await expect(t.db.runInScope(scope, (tx) => tx.insert(customer).values(cust(A.firm, B.sp1, 'x')))).rejects.toThrow();
  });

  it('an sp_user cannot write into another SP of its firm', async () => {
    const scope = { firmId: A.firm, spId: A.sp1, actor: { type: 'sp_user', id: userA } } as const;
    await expect(t.db.runInScope(scope, (tx) => tx.insert(customer).values(cust(A.firm, A.sp2, 'x')))).rejects.toThrow();
  });

  it('a user finds only their own memberships before a firm is chosen', async () => {
    const r = await t.db.runAsUser(userA, async (tx) => ({
      members: await tx.select().from(firmMember),
      sp: await tx.select().from(spUser),
      firms: (await tx.select({ n: firm.name }).from(firm)).map((x) => x.n),
    }));
    expect(r.members).toHaveLength(1);
    expect(r.sp).toHaveLength(1);
    expect(r.firms).toEqual(['Biro A']);
  });
});

describe('audit_event', () => {
  it('accepts inserts and rejects update and delete, even for the system role', async () => {
    const id = newId();
    await t.db.runInScope({ firmId: A.firm, actor: { type: 'member', id: userA } }, (tx) =>
      tx.insert(auditEvent).values({ id, firmId: A.firm, actorType: 'member', action: 'x', entity: 'customer', source: 'api' }));
    const scope = { firmId: A.firm, actor: { type: 'member', id: userA } } as const;
    await expect(t.db.runInScope(scope, (tx) => tx.execute(sql`UPDATE audit_event SET action = 'y'`))).rejects.toThrow();
    await expect(t.db.runInScope(scope, (tx) => tx.execute(sql`DELETE FROM audit_event`))).rejects.toThrow();
    await expect(t.db.runCrossFirm('test', (tx) => tx.execute(sql`DELETE FROM audit_event`))).rejects.toThrow();
  });
});
