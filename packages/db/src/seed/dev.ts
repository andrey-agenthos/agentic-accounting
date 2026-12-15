import { addMoney, mulMoney, normalizeName } from '@sp/domain';
import { eq } from 'drizzle-orm';
import type { Database } from '../database';
import { schema } from '../index';
import { newId } from '../schema/common';
import data from '../../seed/dev-data.json' with { type: 'json' };

/** Same pattern as the web mock's `devSpId`, so mocked screens and API screens agree on SP ids. */
export const devSpId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const DEV_FIRM_ID = '00000000-0000-7000-8000-00000000f001';
export const DEV_USERS = {
  owner: 'owner@demo.ba',
  accountant: 'racunovodja@demo.ba',
  spUser: 'preduzetnik@demo.ba',
} as const;

/**
 * Local development data: one firm, an owner, an accountant assigned to every SP, an SP user for the first SP, 24
 * SPs and a customer list for each. Idempotent. Runs as the system role (cross-firm). `ownerEmail` replaces the
 * owner's address (a hosted demo).
 */
export async function seedDev(db: Database, passwordHash: string, opts: { ownerEmail?: string } = {}): Promise<void> {
  await db.runCrossFirm('dev seed', async (tx) => {
    await tx.insert(schema.firm).values({ id: DEV_FIRM_ID, name: 'Računovodstveni biro Demo' }).onConflictDoNothing();
    // The demo firm has finished the firm wizard, so its owner lands on the app rather than on /onboarding.
    await tx.insert(schema.firmSettings).values({ firmId: DEV_FIRM_ID, onboardingCompletedAt: new Date() }).onConflictDoNothing();

    const user = async (email: string, name: string): Promise<string> => {
      const [existing] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
      if (existing) return existing.id;
      const id = newId();
      await tx.insert(schema.user).values({ id, email, name, emailVerified: true });
      await tx.insert(schema.account).values({ id: newId(), accountId: id, providerId: 'credential', userId: id, password: passwordHash });
      return id;
    };
    const owner = await user(opts.ownerEmail ?? DEV_USERS.owner, 'Vlasnik Demo');
    const accountant = await user(DEV_USERS.accountant, 'Računovođa Demo');
    const spUser = await user(DEV_USERS.spUser, 'Preduzetnik Demo');
    await tx.insert(schema.firmMember).values([
      { firmId: DEV_FIRM_ID, userId: owner, role: 'OWNER' },
      { firmId: DEV_FIRM_ID, userId: accountant, role: 'ACCOUNTANT' },
    ]).onConflictDoNothing();

    for (const [i, s] of data.sps.entries()) {
      const spId = devSpId(i + 1);
      const created = await tx.insert(schema.sp).values({ id: spId, firmId: DEV_FIRM_ID, name: s.name, ownerName: s.owner }).onConflictDoNothing().returning({ id: schema.sp.id });
      // Every SP has a dated category period (business 26.1): a seeded SP is small and not in PDV from 1 January 2025.
      if (created.length > 0) await tx.insert(schema.spRegimePeriod).values({ firmId: DEV_FIRM_ID, spId, taxRegime: 'SMALL_LUMP_SUM', pdvStatus: 'NOT_IN_PDV', validFrom: '2025-01-01' });
      await tx.insert(schema.spAssignment).values({ firmId: DEV_FIRM_ID, spId, userId: accountant }).onConflictDoNothing();
      if (i === 0) await tx.insert(schema.spUser).values({ firmId: DEV_FIRM_ID, spId, userId: spUser }).onConflictDoNothing();

      const [has] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(eq(schema.customer.spId, spId)).limit(1);
      if (has) {
        await seedInvoices(tx, spId, i, accountant);
        continue;
      }
      const rows = [] as (typeof schema.customer.$inferInsert)[];
      const take = 10 + (i % 7);
      for (let k = 0; k < take; k++) {
        const foreign = k % 5 === 4;
        const base = {
          firmId: DEV_FIRM_ID, spId, createdBy: accountant, updatedBy: accountant,
          documentLanguage: foreign ? 'en' : 'ba', numberFormat: foreign ? 'EN' : 'BA',
        };
        if (foreign) {
          const f = data.foreign[(i + k) % data.foreign.length]!;
          rows.push({ ...base, name: f.name, nameKey: normalizeName(f.name), country: f.country, type: 'FOREIGN', city: f.city, address: 'Hauptstrasse 1', defaultCurrency: f.currency, email: `office@${normalizeName(f.name).split(' ')[0]}.com` });
        } else {
          const d = data.domestic[(i * 3 + k) % data.domestic.length]!;
          rows.push({ ...base, name: d.name, nameKey: normalizeName(d.name), country: 'BA', type: 'DOMESTIC_COMPANY', taxId: `44${String(i * 100 + k).padStart(2, '0')}${String(1000000 + k * 7919).padStart(9, '0')}`.slice(0, 13).padEnd(13, '0'), city: d.city, address: 'Svetog Save 12', postalCode: '78000', email: `info@${normalizeName(d.name).split(' ')[0]}.ba` });
        }
      }
      // The same domestic company can appear twice for one SP when the lists wrap; keep the first.
      const seen = new Set<string>();
      await tx.insert(schema.customer).values(rows.filter((r) => (seen.has(r.nameKey) ? false : (seen.add(r.nameKey), true))));
      await seedInvoices(tx, spId, i, accountant);
    }
  });
}

type Tx = Parameters<Parameters<Database['runCrossFirm']>[1]>[0];
const DESCRIPTIONS = ['Izrada web stranice', 'Mjesečno održavanje', 'Konsultantske usluge', 'Prevoz robe', 'Popravka i montaža', 'Dizajn materijala', 'Obuka zaposlenih', 'Licenca za softver'];
const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86_400_000);

/**
 * 20 to 40 invoices per SP over the last ~14 months, in every status, with payments for the paid ones and a few
 * overdue open ones. Deterministic per SP (no randomness), relative to today. Idempotent: skipped when the SP has any.
 */
async function seedInvoices(tx: Tx, spId: string, spIndex: number, actor: string): Promise<void> {
  const [exists] = await tx.select({ id: schema.invoice.id }).from(schema.invoice).where(eq(schema.invoice.spId, spId)).limit(1);
  if (exists) return;
  const customers = await tx.select().from(schema.customer).where(eq(schema.customer.spId, spId)).orderBy(schema.customer.name);
  if (customers.length === 0) return;
  const today = new Date();
  const count = 20 + ((spIndex * 7) % 21);
  const seq = new Map<number, number>();
  const STATUS_CYCLE = ['PAID', 'PAID', 'PAID', 'SENT', 'PAID', 'ISSUED', 'PAID', 'PARTIALLY_PAID', 'SENT', 'PAID', 'DRAFT', 'PAID', 'CANCELLED', 'ISSUED', 'DECLINED'] as const;
  for (let k = 0; k < count; k++) {
    const c = customers[(k * 3 + spIndex) % customers.length]!;
    const age = Math.round(((count - k) / count) * 420) + ((k * 5) % 9);
    const issued = addDays(today, -age);
    const due = addDays(issued, [8, 15, 30][k % 3]!);
    const currency = (c.defaultCurrency?.trim() ?? 'BAM') as 'BAM' | 'EUR' | 'USD';
    const nLines = 1 + (k % 3);
    const lines = Array.from({ length: nLines }, (_, j) => {
      const quantity = String(1 + ((k + j) % 4));
      const unitPrice = (50 + (((k * 37 + j * 91 + spIndex * 13) % 40) * 25)).toFixed(2);
      return { position: j + 1, description: DESCRIPTIONS[(k + j * 3 + spIndex) % DESCRIPTIONS.length]!, quantity, unit: 'kom', unitPrice, amount: mulMoney(unitPrice, quantity) };
    });
    const total = addMoney(...lines.map((l) => l.amount));
    let status: (typeof STATUS_CYCLE)[number] = STATUS_CYCLE[(k + spIndex) % STATUS_CYCLE.length]!;
    // Recent invoices are not yet paid; very old ones are settled.
    if (age < 20 && status === 'PAID') status = 'SENT';
    if (age > 200 && (status === 'SENT' || status === 'ISSUED')) status = 'PAID';
    const year = issued.getUTCFullYear();
    const number = status === 'DRAFT' ? null : (() => { const n = (seq.get(year) ?? 0) + 1; seq.set(year, n); return n; })();
    let paid = '0.00';
    let paidAt: string | null = null;
    const payments: { paidOn: string; amount: string }[] = [];
    if (status === 'PAID') {
      paid = total;
      paidAt = ymd(addDays(issued, 5 + (k % 20)));
      payments.push({ paidOn: paidAt, amount: total });
    } else if (status === 'PARTIALLY_PAID') {
      paid = mulMoney(total, 0.4);
      payments.push({ paidOn: ymd(addDays(issued, 9)), amount: paid });
    }
    const id = newId();
    await tx.insert(schema.invoice).values({
      id, firmId: DEV_FIRM_ID, spId, type: 'INVOICE',
      number: number === null ? null : `${String(number).padStart(3, '0')}/${year}`,
      numberYear: number === null ? null : year, numberSeq: number,
      customerId: c.id, issueDate: ymd(issued), dueDate: ymd(due), currency, total, totalNet: total,
      totalBam: currency === 'BAM' ? total : currency === 'EUR' ? mulMoney(total, '1.95583') : null,
      incomeColumn: 'services', language: c.documentLanguage as 'ba' | 'en',
      status, statusReason: status === 'CANCELLED' ? 'Fakturisano greškom' : status === 'DECLINED' ? 'Kupac odbio uslugu' : null,
      paidAmount: paid, paidAt, sentAt: status === 'DRAFT' || status === 'ISSUED' ? null : addDays(issued, 1),
      createdBy: actor, updatedBy: actor,
    });
    await tx.insert(schema.invoiceLine).values(lines.map((l) => ({ ...l, firmId: DEV_FIRM_ID, spId, invoiceId: id })));
    if (payments.length > 0) await tx.insert(schema.invoicePayment).values(payments.map((p) => ({ ...p, firmId: DEV_FIRM_ID, spId, invoiceId: id })));
  }
}
