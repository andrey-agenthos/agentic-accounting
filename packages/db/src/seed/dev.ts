import { normalizeName } from '@sp/domain';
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
 * SPs and a customer list for each. Idempotent. Runs as the system role (cross-firm).
 */
export async function seedDev(db: Database, passwordHash: string): Promise<void> {
  await db.runCrossFirm('dev seed', async (tx) => {
    await tx.insert(schema.firm).values({ id: DEV_FIRM_ID, name: 'Računovodstveni biro Demo' }).onConflictDoNothing();

    const user = async (email: string, name: string): Promise<string> => {
      const [existing] = await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
      if (existing) return existing.id;
      const id = newId();
      await tx.insert(schema.user).values({ id, email, name, emailVerified: true });
      await tx.insert(schema.account).values({ id: newId(), accountId: id, providerId: 'credential', userId: id, password: passwordHash });
      return id;
    };
    const owner = await user(DEV_USERS.owner, 'Vlasnik Demo');
    const accountant = await user(DEV_USERS.accountant, 'Računovođa Demo');
    const spUser = await user(DEV_USERS.spUser, 'Preduzetnik Demo');
    await tx.insert(schema.firmMember).values([
      { firmId: DEV_FIRM_ID, userId: owner, role: 'OWNER' },
      { firmId: DEV_FIRM_ID, userId: accountant, role: 'ACCOUNTANT' },
    ]).onConflictDoNothing();

    for (const [i, s] of data.sps.entries()) {
      const spId = devSpId(i + 1);
      await tx.insert(schema.sp).values({ id: spId, firmId: DEV_FIRM_ID, name: s.name, ownerName: s.owner }).onConflictDoNothing();
      await tx.insert(schema.spAssignment).values({ firmId: DEV_FIRM_ID, spId, userId: accountant }).onConflictDoNothing();
      if (i === 0) await tx.insert(schema.spUser).values({ firmId: DEV_FIRM_ID, spId, userId: spUser }).onConflictDoNothing();

      const [has] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(eq(schema.customer.spId, spId)).limit(1);
      if (has) continue;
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
    }
  });
}
