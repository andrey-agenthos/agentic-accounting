CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"bucket" text NOT NULL,
	"period" text,
	"document_id" uuid,
	"member_id" uuid,
	"sp_ref" uuid,
	"note" text,
	CONSTRAINT "credit_ledger_reason_chk" CHECK (reason IN ('PLAN_GRANT','PURCHASE','SCAN','REFUND','ADJUSTMENT')),
	CONSTRAINT "credit_ledger_bucket_chk" CHECK (bucket IN ('GRANT','PACK') AND ((bucket = 'GRANT') = (period IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'PENDING_UPLOAD' NOT NULL,
	"file_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text,
	"size_bytes" integer NOT NULL,
	"page_count" integer,
	"sha256" text,
	"duplicate_of" uuid,
	"failure_reason" text,
	"provider_job_id" text,
	"source" text,
	"credits_charged" integer DEFAULT 0 NOT NULL,
	"scanned_by" uuid,
	"scanned_at" timestamp with time zone,
	"extraction" jsonb,
	"reviewed" jsonb,
	"result_entity" text,
	"result_id" uuid,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	CONSTRAINT "document_kind_chk" CHECK (kind IN ('ISSUED_INVOICE','SUPPLIER_BILL')),
	CONSTRAINT "document_status_chk" CHECK (status IN ('PENDING_UPLOAD','UPLOADED','SCANNING','EXTRACTED','MANUAL','CONFIRMED','FAILED','DUPLICATE','DISCARDED')),
	CONSTRAINT "document_source_chk" CHECK (source IS NULL OR source IN ('SCANNED','MANUAL'))
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid,
	"recipient_user_id" uuid,
	"recipient_email" text,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"action_url" text,
	"due_date" date,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'UNREAD' NOT NULL,
	"channel" text NOT NULL,
	"sent_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_recipient_chk" CHECK (recipient_user_id IS NOT NULL OR recipient_email IS NOT NULL),
	CONSTRAINT "notification_severity_chk" CHECK (severity IN ('INFO','WARNING','CRITICAL')),
	CONSTRAINT "notification_status_chk" CHECK (status IN ('UNREAD','READ','DONE','DISMISSED')),
	CONSTRAINT "notification_channel_chk" CHECK (channel IN ('IN_APP','EMAIL'))
);
--> statement-breakpoint
CREATE TABLE "notification_preference" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"in_app" boolean DEFAULT true NOT NULL,
	"email" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_sp_ref_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_ref","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_ledger_firm_idx" ON "credit_ledger" USING btree ("firm_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_ledger_document_idx" ON "credit_ledger" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_grant_uq" ON "credit_ledger" USING btree ("firm_id","period") WHERE reason = 'PLAN_GRANT';--> statement-breakpoint
CREATE INDEX "document_sp_idx" ON "document" USING btree ("sp_id","created_at");--> statement-breakpoint
CREATE INDEX "document_scan_queue_idx" ON "document" USING btree ("status","scanned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "document_sha_uq" ON "document" USING btree ("sp_id","sha256") WHERE sha256 IS NOT NULL AND status NOT IN ('PENDING_UPLOAD','FAILED','DUPLICATE','DISCARDED');--> statement-breakpoint
CREATE INDEX "notification_inbox_idx" ON "notification" USING btree ("firm_id","recipient_user_id","channel","created_at");--> statement-breakpoint
CREATE INDEX "notification_dedupe_idx" ON "notification" USING btree ("firm_id","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_user_dedupe_uq" ON "notification" USING btree ("recipient_user_id","channel","dedupe_key") WHERE recipient_user_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_email_dedupe_uq" ON "notification" USING btree ("recipient_email","channel","dedupe_key") WHERE recipient_user_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_preference_uq" ON "notification_preference" USING btree ("firm_id","user_id","type");
--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer on every table, the restrictive SP layer where `sp_id` exists.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document', 'credit_ledger', 'notification', 'notification_preference'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['document', 'notification'] LOOP
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- The ledger is append-only for the app roles: a correction is a new ADJUSTMENT row.
REVOKE UPDATE, DELETE, TRUNCATE ON credit_ledger FROM app_user, app_system;
