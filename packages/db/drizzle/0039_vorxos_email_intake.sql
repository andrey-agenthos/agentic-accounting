ALTER TABLE "statement_upload" ADD COLUMN "source" text DEFAULT 'UPLOAD' NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_upload" ADD COLUMN "email_message_id" uuid;--> statement-breakpoint
ALTER TABLE "email_intake" ADD COLUMN "vorxos_group_id" text;--> statement-breakpoint
ALTER TABLE "email_intake" ADD COLUMN "vorxos_inbox_id" text;--> statement-breakpoint
ALTER TABLE "email_intake" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "email_message" ADD COLUMN "vorxos_job_id" text;--> statement-breakpoint
ALTER TABLE "email_message" ADD COLUMN "import_state" text;--> statement-breakpoint
ALTER TABLE "email_message" ADD COLUMN "import_note" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "email_intake_vorxos_inbox_uq" ON "email_intake" USING btree ("vorxos_inbox_id");--> statement-breakpoint
CREATE INDEX "email_message_import_idx" ON "email_message" USING btree ("import_state");--> statement-breakpoint
ALTER TABLE "statement_upload" ADD CONSTRAINT "statement_upload_source_chk" CHECK (source IN ('UPLOAD','EMAIL'));--> statement-breakpoint
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_import_chk" CHECK (import_state IS NULL OR import_state IN ('PROCESSING','IMPORTED','UNASSIGNED','NO_STATEMENT','FAILED'));