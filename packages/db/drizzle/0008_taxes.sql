CREATE TABLE "generated_document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"form" text NOT NULL,
	"format" text NOT NULL,
	"return_type" text DEFAULT 'O' NOT NULL,
	"content_hash" text NOT NULL,
	"source_hash" text NOT NULL,
	CONSTRAINT "generated_document_form_chk" CHECK (form IN ('1002','1007')),
	CONSTRAINT "generated_document_format_chk" CHECK (format IN ('PDF','XML')),
	CONSTRAINT "generated_document_type_chk" CHECK (return_type IN ('O','I'))
);
--> statement-breakpoint
CREATE TABLE "sp_lifecycle_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"effective_on" date NOT NULL,
	"activity_type" text,
	"employed_elsewhere" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sp_lifecycle_event_kind_chk" CHECK (kind IN ('ACTIVITY','PAUSE_START','PAUSE_END','CLOSE')),
	CONSTRAINT "sp_lifecycle_event_activity_chk" CHECK ((kind = 'ACTIVITY') = (activity_type IS NOT NULL) AND (activity_type IS NULL OR activity_type IN ('PRIMARY','SUPPLEMENTARY','ADDITIONAL')))
);
--> statement-breakpoint
CREATE TABLE "tax_obligation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"period_year" integer NOT NULL,
	"period_month" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"calculated_amount" numeric(14, 2) NOT NULL,
	"credit_applied" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"due_date" date NOT NULL,
	"breakdown" jsonb NOT NULL,
	"calculation_snapshot" jsonb NOT NULL,
	"frozen" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tax_obligation_kind_chk" CHECK (kind IN ('CONTRIBUTIONS','INCOME_TAX')),
	CONSTRAINT "tax_obligation_month_chk" CHECK (period_month BETWEEN 1 AND 12),
	CONSTRAINT "tax_obligation_amounts_chk" CHECK (amount >= 0 AND calculated_amount >= 0 AND paid_amount >= 0 AND credit_applied >= 0)
);
--> statement-breakpoint
CREATE TABLE "tax_obligation_payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"paid_on" date NOT NULL,
	"source" text NOT NULL,
	"statement_line_id" uuid,
	"expense_id" uuid,
	CONSTRAINT "tax_obligation_payment_source_chk" CHECK (source IN ('MANUAL','STATEMENT')),
	CONSTRAINT "tax_obligation_payment_amount_chk" CHECK (amount > 0)
);
--> statement-breakpoint
ALTER TABLE "generated_document" ADD CONSTRAINT "generated_document_obligation_id_tax_obligation_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."tax_obligation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_document" ADD CONSTRAINT "generated_document_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_lifecycle_event" ADD CONSTRAINT "sp_lifecycle_event_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_obligation" ADD CONSTRAINT "tax_obligation_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_obligation_payment" ADD CONSTRAINT "tax_obligation_payment_obligation_id_tax_obligation_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."tax_obligation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_obligation_payment" ADD CONSTRAINT "tax_obligation_payment_expense_id_expense_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expense"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_obligation_payment" ADD CONSTRAINT "tax_obligation_payment_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generated_document_obl_idx" ON "generated_document" USING btree ("obligation_id","form","format","created_at");--> statement-breakpoint
CREATE INDEX "sp_lifecycle_event_sp_idx" ON "sp_lifecycle_event" USING btree ("sp_id","effective_on","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_obligation_period_uq" ON "tax_obligation" USING btree ("sp_id","kind","period_year","period_month");--> statement-breakpoint
CREATE INDEX "tax_obligation_firm_due_idx" ON "tax_obligation" USING btree ("firm_id","due_date");--> statement-breakpoint
CREATE INDEX "tax_obligation_payment_obl_idx" ON "tax_obligation_payment" USING btree ("obligation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_obligation_payment_line_uq" ON "tax_obligation_payment" USING btree ("obligation_id","statement_line_id") WHERE statement_line_id IS NOT NULL;--> statement-breakpoint
-- Row level security for the taxes slice (tech spec 03 §3.2): firm layer, then the SP restriction.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sp_lifecycle_event', 'tax_obligation', 'tax_obligation_payment', 'generated_document'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
