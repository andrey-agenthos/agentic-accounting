import { integer, timestamp, uuid } from 'drizzle-orm/pg-core';
import { v7 } from 'uuid';

export const newId = (): string => v7();

/** Standard columns (tech spec 03 §3.1). Ids are UUIDv7 made in the app for index locality. */
export const standardColumns = () => ({
  id: uuid('id').primaryKey().$defaultFn(newId),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});
