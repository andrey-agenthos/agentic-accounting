CREATE TABLE "bank_account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"bank_name" text,
	"account_number" text NOT NULL,
	"iban" text,
	"currency" char(3) NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"origin" text DEFAULT 'MANUAL' NOT NULL,
	CONSTRAINT "bank_account_origin_chk" CHECK (origin IN ('MANUAL','STATEMENT'))
);
--> statement-breakpoint
CREATE TABLE "match_rule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"scope" text DEFAULT 'SP' NOT NULL,
	"direction" text NOT NULL,
	"key_type" text NOT NULL,
	"key" text NOT NULL,
	"outcome_class" text NOT NULL,
	"customer_id" uuid,
	"status" text DEFAULT 'TRUSTED' NOT NULL,
	"confirmations" integer DEFAULT 1 NOT NULL,
	"reversals" integer DEFAULT 0 NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"last_hit_at" timestamp with time zone,
	"created_from_line_id" uuid,
	"created_by_actor_type" text NOT NULL,
	CONSTRAINT "match_rule_scope_chk" CHECK (scope = 'SP'),
	CONSTRAINT "match_rule_key_type_chk" CHECK (key_type IN ('ACCOUNT','NAME_KEY')),
	CONSTRAINT "match_rule_status_chk" CHECK (status IN ('TRUSTED','SUGGEST','DISABLED'))
);
--> statement-breakpoint
CREATE TABLE "statement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"upload_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"file_name" text NOT NULL,
	"bank_name" text,
	"account_number" text NOT NULL,
	"iban" text,
	"statement_number" text,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"currency" char(3) NOT NULL,
	"opening_balance" numeric(14, 2) NOT NULL,
	"closing_balance" numeric(14, 2) NOT NULL,
	"total_in" numeric(14, 2) NOT NULL,
	"total_out" numeric(14, 2) NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'PARSED' NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"booked_at" timestamp with time zone,
	"booked_by" uuid,
	CONSTRAINT "statement_status_chk" CHECK (status IN ('PARSED','BOOKED','SUPERSEDED','DELETED'))
);
--> statement-breakpoint
CREATE TABLE "statement_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"row_index" integer NOT NULL,
	"posted_at" date NOT NULL,
	"value_date" date,
	"direction" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"counterparty_name" text DEFAULT '' NOT NULL,
	"counterparty_account" text,
	"reference" text,
	"bank_reference" text,
	"fee" numeric(14, 2),
	"balance_after" numeric(14, 2),
	"fingerprint" text NOT NULL,
	"resolution" text DEFAULT 'PENDING' NOT NULL,
	"class" text,
	"confidence_band" text,
	"score" integer,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matched_customer_id" uuid,
	"matched_invoice_id" uuid,
	"applied_rule_id" uuid,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	CONSTRAINT "statement_line_direction_chk" CHECK (direction IN ('IN','OUT')),
	CONSTRAINT "statement_line_sign_chk" CHECK ((direction = 'IN' AND amount >= 0) OR (direction = 'OUT' AND amount <= 0)),
	CONSTRAINT "statement_line_resolution_chk" CHECK (resolution IN ('PENDING','AUTO','CONFIRMED','MANUAL','REVIEW','REVIEW_NO_SUGGESTION','SKIPPED_OVERLAP','IGNORED'))
);
--> statement-breakpoint
CREATE TABLE "statement_upload" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text,
	"status" text DEFAULT 'PENDING_UPLOAD' NOT NULL,
	"failure_reason" text,
	"provider_job_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"statement_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "statement_upload_status_chk" CHECK (status IN ('PENDING_UPLOAD','QUEUED','PROCESSING','COMPLETED','FAILED','DUPLICATE'))
);
--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_rule" ADD CONSTRAINT "match_rule_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_rule" ADD CONSTRAINT "match_rule_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement" ADD CONSTRAINT "statement_upload_id_statement_upload_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."statement_upload"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement" ADD CONSTRAINT "statement_bank_account_id_bank_account_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement" ADD CONSTRAINT "statement_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line" ADD CONSTRAINT "statement_line_statement_id_statement_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."statement"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line" ADD CONSTRAINT "statement_line_matched_customer_id_customer_id_fk" FOREIGN KEY ("matched_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line" ADD CONSTRAINT "statement_line_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_upload" ADD CONSTRAINT "statement_upload_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_account_sp_number_uq" ON "bank_account" USING btree ("sp_id","account_number","currency");--> statement-breakpoint
CREATE UNIQUE INDEX "match_rule_key_uq" ON "match_rule" USING btree ("sp_id","direction","key_type","key");--> statement-breakpoint
CREATE INDEX "statement_sp_period_idx" ON "statement" USING btree ("sp_id","period_to","id");--> statement-breakpoint
CREATE INDEX "statement_upload_idx" ON "statement" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "statement_line_sp_date_idx" ON "statement_line" USING btree ("sp_id","posted_at","id");--> statement-breakpoint
CREATE INDEX "statement_line_statement_idx" ON "statement_line" USING btree ("statement_id","row_index");--> statement-breakpoint
CREATE INDEX "statement_line_review_idx" ON "statement_line" USING btree ("sp_id","resolution");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_line_fingerprint_uq" ON "statement_line" USING btree ("sp_id","fingerprint") WHERE resolution <> 'SKIPPED_OVERLAP';--> statement-breakpoint
CREATE INDEX "statement_upload_sp_idx" ON "statement_upload" USING btree ("sp_id","created_at");--> statement-breakpoint
CREATE INDEX "statement_upload_queue_idx" ON "statement_upload" USING btree ("status","queued_at");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_upload_sha_uq" ON "statement_upload" USING btree ("sp_id","sha256") WHERE status IN ('QUEUED','PROCESSING','COMPLETED') AND sha256 IS NOT NULL;
--> statement-breakpoint
-- Row level security for the statements slice (tech spec 03 §3.2): firm layer plus the restrictive SP layer.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_account', 'statement_upload', 'statement', 'statement_line', 'match_rule'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Transaction search: unaccented, lower-cased, trigram. The list compiler uses the same expression.
CREATE INDEX statement_line_search_idx ON statement_line USING gin (
  f_unaccent(lower(counterparty_name || ' ' || description || ' ' || coalesce(reference, ''))) gin_trgm_ops
);
