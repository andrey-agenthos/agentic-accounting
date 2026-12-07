import { migrateDatabase } from '../database';

const url = process.env.DATABASE_OWNER_URL ?? 'postgres://app_owner:app_owner@localhost:5432/sp';
await migrateDatabase(url);
console.log('migrations applied');
