import { Database, DEV_USERS, seedDev } from '@sp/db';
import { hashPassword } from '../platform/auth';

/** Local development data. The sign-in password for the demo users is DEV_PASSWORD below; it is never used outside dev. */
const DEV_PASSWORD = 'demo-password-123';

const url = process.env.DATABASE_SYSTEM_URL;
if (!url) throw new Error('DATABASE_SYSTEM_URL is required (the app_system role)');
const db = new Database({ url, systemUrl: url, max: 2 });
await seedDev(db, await hashPassword(DEV_PASSWORD));
await db.close();
console.log(`Seeded dev data. Users: ${Object.values(DEV_USERS).join(', ')}`);
