import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { standardColumns } from './common';
import { sp } from './tenancy';

/**
 * Document upload, OCR and credits (business 09). `document` is SP-owned (tech spec 03 §3.1); `credit_ledger` is
 * firm-level (credits are pooled per firm, business 9.2) and only references an SP in `sp_ref`, never `sp_id`, so an
 * SP user's session still sees the pooled balance it spends from.
 */
export const document = pgTable(
  'document',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    spId: uuid('sp_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('PENDING_UPLOAD'),
    fileName: text('file_name').notNull(),
    storageKey: text('storage_key').notNull(),
    mime: text('mime'),
    sizeBytes: integer('size_bytes').notNull(),
    pageCount: integer('page_count'),
    sha256: text('sha256'),
    /** The live document with identical content (business 9.4, AC-9.5). */
    duplicateOf: uuid('duplicate_of'),
    failureReason: text('failure_reason'),
    providerJobId: text('provider_job_id'),
    /** `SCANNED` or `MANUAL` ("Ručno", business 9.6); null until decided. */
    source: text('source'),
    creditsCharged: integer('credits_charged').notNull().default(0),
    scannedBy: uuid('scanned_by'),
    scannedAt: timestamp('scanned_at', { withTimezone: true }),
    /** Normalized provider result: `{ fields, confidence, lines, warnings }`. Never the raw response. */
    extraction: jsonb('extraction'),
    /** What the user confirmed in the review form. */
    reviewed: jsonb('reviewed'),
    resultEntity: text('result_entity'),
    resultId: uuid('result_id'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by'),
  },
  (t) => [
    foreignKey({ columns: [t.spId, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('document_sp_idx').on(t.spId, t.createdAt),
    index('document_scan_queue_idx').on(t.status, t.scannedAt),
    // Identical content for the same SP is one live document (business 9.4); race-safe.
    uniqueIndex('document_sha_uq').on(t.spId, t.sha256).where(sql`sha256 IS NOT NULL AND status NOT IN ('PENDING_UPLOAD','FAILED','DUPLICATE','DISCARDED')`),
    check('document_kind_chk', sql`kind IN ('ISSUED_INVOICE','SUPPLIER_BILL')`),
    check('document_status_chk', sql`status IN ('PENDING_UPLOAD','UPLOADED','SCANNING','EXTRACTED','MANUAL','CONFIRMED','FAILED','DUPLICATE','DISCARDED')`),
    check('document_source_chk', sql`source IS NULL OR source IN ('SCANNED','MANUAL')`),
  ],
);

export const creditLedger = pgTable(
  'credit_ledger',
  {
    ...standardColumns(),
    firmId: uuid('firm_id').notNull(),
    /** Signed credits: a scan is negative, a grant or refund positive. */
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    /** `GRANT` credits expire with `period`; `PACK` credits never expire and are spent after the grant (business 9.2). */
    bucket: text('bucket').notNull(),
    /** `YYYY-MM` (Europe/Sarajevo) for GRANT rows. */
    period: text('period'),
    documentId: uuid('document_id').references(() => document.id),
    memberId: uuid('member_id'),
    spRef: uuid('sp_ref'),
    note: text('note'),
  },
  (t) => [
    foreignKey({ columns: [t.spRef, t.firmId], foreignColumns: [sp.id, sp.firmId] }),
    index('credit_ledger_firm_idx').on(t.firmId, t.createdAt),
    index('credit_ledger_document_idx').on(t.documentId),
    uniqueIndex('credit_ledger_grant_uq').on(t.firmId, t.period).where(sql`reason = 'PLAN_GRANT'`),
    check('credit_ledger_reason_chk', sql`reason IN ('PLAN_GRANT','PURCHASE','SCAN','REFUND','ADJUSTMENT')`),
    check('credit_ledger_bucket_chk', sql`bucket IN ('GRANT','PACK') AND ((bucket = 'GRANT') = (period IS NOT NULL))`),
  ],
);
