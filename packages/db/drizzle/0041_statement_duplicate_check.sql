ALTER TABLE "statement" ADD COLUMN "provider_document_id" text;--> statement-breakpoint
ALTER TABLE "statement" ADD COLUMN "duplicate_check" text;--> statement-breakpoint
ALTER TABLE "statement" ADD COLUMN "duplicate_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "statement" ADD COLUMN "duplicate_of" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "statement" ADD COLUMN "counted_with" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
CREATE INDEX "statement_duplicate_due_idx" ON "statement" USING btree ("duplicate_checked_at") WHERE status = 'PARSED' AND duplicate_check IN ('PENDING','OPEN');--> statement-breakpoint
ALTER TABLE "statement" ADD CONSTRAINT "statement_duplicate_check_chk" CHECK (duplicate_check IN ('PENDING','CLEAR','OPEN'));