CREATE TABLE "billing_invoice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"number" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"active_sp_count" integer NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"method" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"due_on" date NOT NULL,
	"paid_at" timestamp with time zone,
	"provider_ref" text,
	CONSTRAINT "billing_invoice_status_chk" CHECK (status IN ('OPEN','PAID','VOID','FAILED')),
	CONSTRAINT "billing_invoice_method_chk" CHECK (method IN ('CARD','TRANSFER'))
);
--> statement-breakpoint
CREATE TABLE "data_export" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"requested_by" uuid NOT NULL,
	"storage_key" text,
	"file_name" text,
	"size_bytes" integer,
	"failure" text,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "data_export_kind_chk" CHECK (kind IN ('SP','FIRM')),
	CONSTRAINT "data_export_status_chk" CHECK (status IN ('QUEUED','RUNNING','READY','FAILED','EXPIRED')),
	CONSTRAINT "data_export_scope_chk" CHECK ((kind = 'SP' AND sp_id IS NOT NULL) OR (kind = 'FIRM' AND sp_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE "firm_bank_account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"bank_name" text,
	"account_number" text NOT NULL,
	"iban" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firm_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"jib" text,
	"address" text,
	"city" text,
	"municipality" text,
	"email" text,
	"phone" text,
	"license_number" text,
	"default_fee" numeric(14, 2),
	"fee_due_day" integer DEFAULT 15 NOT NULL,
	"fee_charge_mode" text DEFAULT 'ARREARS' NOT NULL,
	"fee_slip_purpose" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"purge_after" timestamp with time zone,
	"purged_at" timestamp with time zone,
	CONSTRAINT "firm_settings_fee_mode_chk" CHECK (fee_charge_mode IN ('ADVANCE','ARREARS')),
	CONSTRAINT "firm_settings_due_day_chk" CHECK (fee_due_day BETWEEN 1 AND 28)
);
--> statement-breakpoint
CREATE TABLE "sp_fee_schedule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	CONSTRAINT "sp_fee_schedule_amount_chk" CHECK (amount >= 0)
);
--> statement-breakpoint
CREATE TABLE "sp_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"invoice_number_pattern" text DEFAULT '{N}/{YYYY}' NOT NULL,
	"payment_terms_days" integer DEFAULT 15 NOT NULL,
	"default_income_column" text DEFAULT 'services' NOT NULL,
	"template" text DEFAULT 'classic' NOT NULL,
	"accent_color" text,
	"document_language" text DEFAULT 'ba' NOT NULL,
	"notes" text,
	"footer" text,
	"place_of_issue" text,
	"valid_without_stamp" boolean DEFAULT true NOT NULL,
	"non_vat_note" text,
	"treasury_account" text,
	"auto_apply_classes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"category_extras" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_opt_outs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ended_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	CONSTRAINT "sp_settings_income_column_chk" CHECK (default_income_column IN ('services','goods','products','other')),
	CONSTRAINT "sp_settings_language_chk" CHECK (document_language IN ('ba','en')),
	CONSTRAINT "sp_settings_terms_chk" CHECK (payment_terms_days BETWEEN 0 AND 365)
);
--> statement-breakpoint
CREATE TABLE "subscription" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"status" text DEFAULT 'trialing' NOT NULL,
	"method" text,
	"interval" text DEFAULT 'MONTH' NOT NULL,
	"trial_ends_at" timestamp with time zone NOT NULL,
	"current_period_start" date,
	"current_period_end" date,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"grace_ends_at" timestamp with time zone,
	"provider" text,
	"provider_customer_ref" text,
	"provider_subscription_ref" text,
	CONSTRAINT "subscription_status_chk" CHECK (status IN ('trialing','active','past_due','paused','cancelled')),
	CONSTRAINT "subscription_method_chk" CHECK (method IS NULL OR method IN ('CARD','TRANSFER')),
	CONSTRAINT "subscription_interval_chk" CHECK (interval IN ('MONTH','YEAR'))
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"language" text DEFAULT 'ba' NOT NULL,
	"theme" text DEFAULT 'system' NOT NULL,
	"phone" text,
	"deleted_at" timestamp with time zone,
	"anonymize_after" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_language_chk" CHECK (language IN ('ba','en')),
	CONSTRAINT "user_settings_theme_chk" CHECK (theme IN ('light','dark','system'))
);
--> statement-breakpoint
ALTER TABLE "billing_invoice" ADD CONSTRAINT "billing_invoice_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_export" ADD CONSTRAINT "data_export_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_export" ADD CONSTRAINT "data_export_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD CONSTRAINT "firm_bank_account_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_fee_schedule" ADD CONSTRAINT "sp_fee_schedule_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD CONSTRAINT "sp_settings_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoice_number_uq" ON "billing_invoice" USING btree ("firm_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoice_period_uq" ON "billing_invoice" USING btree ("firm_id","period_start") WHERE status <> 'VOID';--> statement-breakpoint
CREATE INDEX "data_export_firm_idx" ON "data_export" USING btree ("firm_id","created_at");--> statement-breakpoint
CREATE INDEX "data_export_queue_idx" ON "data_export" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_bank_account_number_uq" ON "firm_bank_account" USING btree ("firm_id","account_number");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_bank_account_default_uq" ON "firm_bank_account" USING btree ("firm_id") WHERE is_default AND is_active;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_settings_firm_uq" ON "firm_settings" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sp_fee_schedule_sp_from_uq" ON "sp_fee_schedule" USING btree ("sp_id","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "sp_settings_sp_uq" ON "sp_settings" USING btree ("sp_id");--> statement-breakpoint
CREATE INDEX "sp_settings_purge_idx" ON "sp_settings" USING btree ("purge_after") WHERE purge_after IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_firm_uq" ON "subscription" USING btree ("firm_id");--> statement-breakpoint
CREATE INDEX "user_settings_anonymize_idx" ON "user_settings" USING btree ("anonymize_after") WHERE anonymized_at IS NULL AND anonymize_after IS NOT NULL;--> statement-breakpoint
--> statement-breakpoint
-- Row level security for the settings slice (tech spec 03 §3.2). Firm-level tables have the firm policy only; SP-level
-- tables add the restrictive SP layer. `user_settings` is global (like the auth tables): the user's own row only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['firm_settings', 'firm_bank_account', 'subscription', 'billing_invoice', 'sp_settings', 'sp_fee_schedule', 'data_export'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['sp_settings', 'sp_fee_schedule', 'data_export'] LOOP
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Firm-level rows an SP user has no business with. The subscription and the firm state stay readable (business 90.2:
-- read-only for SPs, and the read-only mode of a firm applies to its SP users too).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['firm_bank_account', 'billing_invoice'] LOOP
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL)', t);
  END LOOP;
END $$;
