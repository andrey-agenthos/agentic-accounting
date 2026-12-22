ALTER TABLE "statement_upload" DROP CONSTRAINT "statement_upload_status_chk";--> statement-breakpoint
ALTER TABLE "statement_upload" ADD CONSTRAINT "statement_upload_status_chk" CHECK (status IN ('PENDING_UPLOAD','QUEUED','PROCESSING','COMPLETED','FAILED','DUPLICATE','DELETED'));--> statement-breakpoint
-- Files whose statements were all deleted before this change: their upload stayed COMPLETED, so the same file was refused as
-- already uploaded. The purger then removes the files. Forced RLS is lifted for this transaction only (as 0029 and 0038).
ALTER TABLE "statement_upload" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "statement_upload" u SET status = 'DELETED', updated_at = now()
WHERE u.status = 'COMPLETED'
  AND EXISTS (SELECT 1 FROM "statement" s WHERE s.upload_id = u.id AND s.status = 'DELETED')
  AND NOT EXISTS (SELECT 1 FROM "statement" s WHERE s.upload_id = u.id AND s.status <> 'DELETED');--> statement-breakpoint
ALTER TABLE "statement_upload" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement" FORCE ROW LEVEL SECURITY;
