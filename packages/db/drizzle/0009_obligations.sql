CREATE TABLE "fee_schedule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'BAM' NOT NULL,
	"valid_from_month" text NOT NULL,
	"valid_to_month" text,
	CONSTRAINT "fee_schedule_amount_chk" CHECK (amount >= 0),
	CONSTRAINT "fee_schedule_period_chk" CHECK (valid_from_month ~ '^\d{4}-(0[1-9]|1[0-2])$' AND (valid_to_month IS NULL OR valid_to_month >= valid_from_month))
);
--> statement-breakpoint
CREATE TABLE "obligation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"period" text NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"due_date" date NOT NULL,
	"paid_on" date,
	"paid_via" text,
	"statement_line_id" uuid,
	"waived_reason" text,
	CONSTRAINT "obligation_kind_chk" CHECK (kind IN ('INCOME_TAX','CONTRIBUTIONS','SERVICE_FEE')),
	CONSTRAINT "obligation_status_chk" CHECK (status IN ('OPEN','PAID','PAID_PARTLY','WAIVED')),
	CONSTRAINT "obligation_period_chk" CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "obligation_amount_chk" CHECK (amount > 0 AND paid_amount >= 0),
	CONSTRAINT "obligation_paid_via_chk" CHECK (paid_via IS NULL OR paid_via IN ('MANUAL','STATEMENT'))
);
--> statement-breakpoint
CREATE TABLE "obligation_email" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"recipients" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"month_amount" numeric(14, 2) NOT NULL,
	"content_hash" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"provider_message_id" text,
	"sent_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"correction" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "obligation_email_status_chk" CHECK (status IN ('QUEUED','SENT','FAILED')),
	CONSTRAINT "obligation_email_period_chk" CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "fee_schedule" ADD CONSTRAINT "fee_schedule_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation_email" ADD CONSTRAINT "obligation_email_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_schedule_sp_from_uq" ON "fee_schedule" USING btree ("sp_id","valid_from_month");--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_sp_period_kind_uq" ON "obligation" USING btree ("sp_id","period","kind");--> statement-breakpoint
CREATE INDEX "obligation_firm_period_idx" ON "obligation" USING btree ("firm_id","period");--> statement-breakpoint
CREATE INDEX "obligation_due_idx" ON "obligation" USING btree ("firm_id","status","due_date");--> statement-breakpoint
CREATE INDEX "obligation_email_sp_period_idx" ON "obligation_email" USING btree ("sp_id","period","created_at");--> statement-breakpoint
CREATE INDEX "obligation_email_firm_period_idx" ON "obligation_email" USING btree ("firm_id","period","status");--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_email_queued_uq" ON "obligation_email" USING btree ("sp_id","period") WHERE status = 'QUEUED';--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer plus the restrictive SP layer; every table here is SP-owned.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['obligation', 'fee_schedule', 'obligation_email'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
