import { Database, DEV_USERS, seedDev } from '@sp/db';
import { hashPassword } from '../platform/auth';

/**
 * Demo data. Locally the demo users sign in with DEV_PASSWORD. A hosted demo must choose its own: under
 * NODE_ENV=production the script refuses to run without SEED_PASSWORD. SEED_OWNER_EMAIL replaces the owner's address.
 */
const DEV_PASSWORD = 'demo-password-123';

const url = process.env.DATABASE_SYSTEM_URL;
if (!url) throw new Error('DATABASE_SYSTEM_URL is required (the app_system role)');
const password = process.env.SEED_PASSWORD || (process.env.NODE_ENV === 'production' ? undefined : DEV_PASSWORD);
if (!password) throw new Error('SEED_PASSWORD is required under NODE_ENV=production');
const ownerEmail = process.env.SEED_OWNER_EMAIL || DEV_USERS.owner;
const db = new Database({ url, systemUrl: url, max: 2 });
await seedDev(db, await hashPassword(password), { ownerEmail });
await db.close();
console.log(`Seeded dev data. Users: ${[ownerEmail, DEV_USERS.accountant, DEV_USERS.spUser].join(', ')}`);
