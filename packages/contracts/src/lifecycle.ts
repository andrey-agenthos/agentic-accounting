import { z } from 'zod';
import { IdSchema, SpParamsSchema } from './common';
import { defineOperation } from './operation';
import { SpRowSchema } from './sps';

/** Data download (business 19.5) and deletion (19.6). */
export const EXPORT_KINDS = ['SP', 'FIRM'] as const;
export const EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const ExportRowSchema = z.object({
  id: IdSchema,
  kind: z.enum(EXPORT_KINDS),
  sp_id: IdSchema.nullable(),
  sp_name: z.string().nullable(),
  status: z.enum(EXPORT_STATUSES),
  file_name: z.string().nullable(),
  size_bytes: z.number().int().nullable(),
  failure: z.string().nullable(),
  requested_at: z.string(),
  finished_at: z.string().nullable(),
  expires_at: z.string().nullable(),
});
export type ExportRow = z.infer<typeof ExportRowSchema>;
export const ExportListSchema = z.object({ rows: z.array(ExportRowSchema) });
export const ExportLinkSchema = z.object({ url: z.string(), expires_at: z.string(), file_name: z.string() });
const ExportParams = z.object({ id: IdSchema });
const OkSchema = z.object({ ok: z.literal(true) });

export const spExportsRequest = defineOperation({
  name: 'sp_exports.request', method: 'POST', path: '/sp/:spId/exports', scope: 'sp', permission: 'export:sp',
  params: SpParamsSchema, output: ExportRowSchema, read: false, allowWhenReadOnly: true, errors: ['NOT_FOUND', 'FORBIDDEN'], events: ['export.requested'],
});
export const spExportsList = defineOperation({
  name: 'sp_exports.list', method: 'GET', path: '/sp/:spId/exports', scope: 'sp', permission: 'export:sp',
  params: SpParamsSchema, output: ExportListSchema, read: true, errors: ['NOT_FOUND', 'FORBIDDEN'],
});
export const spExportsLink = defineOperation({
  name: 'sp_exports.link', method: 'POST', path: '/sp/:spId/exports/:id/link', scope: 'sp', permission: 'export:sp',
  params: SpParamsSchema.extend({ id: IdSchema }), output: ExportLinkSchema, read: false, allowWhenReadOnly: true,
  errors: ['EXPORT_NOT_READY', 'NOT_FOUND', 'FORBIDDEN'], events: ['export.downloaded'],
});
export const firmExportsRequest = defineOperation({
  name: 'firm_exports.request', method: 'POST', path: '/firm/exports', scope: 'firm', permission: 'export:firm',
  output: ExportRowSchema, read: false, allowWhenReadOnly: true, errors: ['FORBIDDEN'], events: ['export.requested'],
});
export const firmExportsList = defineOperation({
  name: 'firm_exports.list', method: 'GET', path: '/firm/exports', scope: 'firm', permission: 'export:firm',
  output: ExportListSchema, read: true, errors: ['FORBIDDEN'],
});
export const firmExportsLink = defineOperation({
  name: 'firm_exports.link', method: 'POST', path: '/firm/exports/:id/link', scope: 'firm', permission: 'export:firm',
  params: ExportParams, output: ExportLinkSchema, read: false, allowWhenReadOnly: true,
  errors: ['EXPORT_NOT_READY', 'NOT_FOUND', 'FORBIDDEN'], events: ['export.downloaded'],
});

/** End an SP (OWNER): ENDED and read-only, purged after `retention.years`. A draft or an SP without booked data may be purged at once. */
export const SpEndSchema = z.object({ expected_version: z.number().int().min(1), purge_now: z.boolean().optional() });
export const spsEnd = defineOperation({
  name: 'sps.end', method: 'POST', path: '/sp/:spId/end', scope: 'sp', permission: 'lifecycle:sp',
  params: SpParamsSchema, body: SpEndSchema, output: SpRowSchema, read: false,
  errors: ['INVALID_STATE', 'VERSION_CONFLICT', 'NOT_FOUND', 'FORBIDDEN'], events: ['sp.ended'],
});

/** Close the firm (OWNER): subscription cancelled, books kept read-only for `retention.years`, other data purged after the grace period. */
export const FirmCloseSchema = z.object({ confirm_name: z.string().trim().min(1) });
export const firmClose = defineOperation({
  name: 'firm.close', method: 'POST', path: '/firm/close', scope: 'firm', permission: 'lifecycle:firm',
  body: FirmCloseSchema, output: OkSchema, read: false, allowWhenReadOnly: true,
  errors: ['VALIDATION_FAILED', 'INVALID_STATE', 'FORBIDDEN'], events: ['firm.closed'],
});
