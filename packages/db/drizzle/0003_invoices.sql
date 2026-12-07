CREATE TABLE "invoice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"type" text DEFAULT 'INVOICE' NOT NULL,
	"number" text,
	"number_year" integer,
	"number_seq" integer,
	"customer_id" uuid NOT NULL,
	"issue_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"total_bam" numeric(14, 2),
	"income_column" text DEFAULT 'services' NOT NULL,
	"language" text DEFAULT 'ba' NOT NULL,
	"notes" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"status_reason" text,
	"paid_at" date,
	"paid_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"source" text DEFAULT 'CREATED' NOT NULL,
	"fiscal_receipt_number" text,
	"sent_at" timestamp with time zone,
	CONSTRAINT "invoice_type_chk" CHECK (type IN ('INVOICE','PROFORMA')),
	CONSTRAINT "invoice_status_chk" CHECK (status IN ('DRAFT','ISSUED','SENT','PARTIALLY_PAID','PAID','DECLINED','CANCELLED')),
	CONSTRAINT "invoice_source_chk" CHECK (source IN ('CREATED','UPLOADED')),
	CONSTRAINT "invoice_language_chk" CHECK (language IN ('ba','en')),
	CONSTRAINT "invoice_income_column_chk" CHECK (income_column IN ('services','goods','products','other')),
	CONSTRAINT "invoice_dates_chk" CHECK (due_date >= issue_date),
	CONSTRAINT "invoice_number_chk" CHECK (status = 'DRAFT' OR number IS NOT NULL),
	CONSTRAINT "invoice_paid_chk" CHECK (paid_amount >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(12, 3) DEFAULT '1' NOT NULL,
	"unit" text,
	"unit_price" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	CONSTRAINT "invoice_line_qty_chk" CHECK (quantity > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	CONSTRAINT "invoice_payment_source_chk" CHECK (source IN ('MANUAL','STATEMENT')),
	CONSTRAINT "invoice_payment_amount_chk" CHECK (amount > 0)
);
--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD CONSTRAINT "invoice_line_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD CONSTRAINT "invoice_payment_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD CONSTRAINT "invoice_payment_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_sp_number_uq" ON "invoice" USING btree ("sp_id","type","number_year","number") WHERE number IS NOT NULL;--> statement-breakpoint
CREATE INDEX "invoice_sp_issue_idx" ON "invoice" USING btree ("firm_id","sp_id","issue_date","id");--> statement-breakpoint
CREATE INDEX "invoice_sp_status_idx" ON "invoice" USING btree ("sp_id","status");--> statement-breakpoint
CREATE INDEX "invoice_customer_idx" ON "invoice" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "invoice_line_invoice_idx" ON "invoice_line" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "invoice_payment_invoice_idx" ON "invoice_payment" USING btree ("invoice_id","paid_on");--> statement-breakpoint
-- Row level security for the invoice tables (same pattern as migration 0001): firm layer, then the SP restriction.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice', 'invoice_line', 'invoice_payment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
