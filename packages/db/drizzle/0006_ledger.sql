CREATE TABLE "expense" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"date" date NOT NULL,
	"title" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_bam" numeric(14, 2),
	"category_id" uuid,
	"system_category" text,
	"supplier" text,
	"class" text DEFAULT 'EXPENSE' NOT NULL,
	"source" text NOT NULL,
	"statement_line_id" uuid,
	"supplier_document_id" uuid,
	"obligation_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"notes" text,
	CONSTRAINT "expense_source_chk" CHECK (source IN ('STATEMENT','MANUAL','DOCUMENT')),
	CONSTRAINT "expense_class_chk" CHECK (class IN ('EXPENSE','BANK_FEE','CONTRIBUTION_PAYMENT','INCOME_TAX_PAYMENT','OTHER_PUBLIC_REVENUE','SERVICE_FEE_PAYMENT')),
	CONSTRAINT "expense_system_category_chk" CHECK (system_category IS NULL OR system_category IN ('SYS_TAXES','SYS_FEES_PUBLIC','SYS_BANK','SYS_ACCOUNTING')),
	CONSTRAINT "expense_one_category_chk" CHECK (NOT (category_id IS NOT NULL AND system_category IS NOT NULL)),
	CONSTRAINT "expense_amount_chk" CHECK (amount > 0)
);
--> statement-breakpoint
CREATE TABLE "expense_category" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid,
	"name_ba" text NOT NULL,
	"name_en" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"color" text DEFAULT 'slate' NOT NULL,
	"parent_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"merged_into" uuid,
	"seed_key" text
);
--> statement-breakpoint
CREATE TABLE "income_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"entry_number" integer NOT NULL,
	"posted_at" date NOT NULL,
	"description" text NOT NULL,
	"products" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"goods" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"services" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"other" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"financial" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"pdv" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"storno_at" timestamp with time zone,
	"storno_reason" text,
	"statement_line_id" uuid,
	"invoice_payment_id" uuid,
	"invoice_id" uuid,
	"customer_id" uuid,
	"acknowledged_at" timestamp with time zone,
	CONSTRAINT "income_entry_source_chk" CHECK (source IN ('STATEMENT','MANUAL','INVOICE_MANUAL','CASH_REPORT')),
	CONSTRAINT "income_entry_status_chk" CHECK (status IN ('ACTIVE','STORNO')),
	CONSTRAINT "income_entry_total_chk" CHECK (total = products + goods + services + other + financial + pdv),
	CONSTRAINT "income_entry_amounts_chk" CHECK (products >= 0 AND goods >= 0 AND services >= 0 AND other >= 0 AND financial >= 0 AND pdv >= 0),
	CONSTRAINT "income_entry_year_chk" CHECK (year = extract(year FROM posted_at)::int)
);
--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_category_id_expense_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_statement_line_id_statement_line_id_fk" FOREIGN KEY ("statement_line_id") REFERENCES "public"."statement_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_parent_id_expense_category_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."expense_category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_statement_line_id_statement_line_id_fk" FOREIGN KEY ("statement_line_id") REFERENCES "public"."statement_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_invoice_payment_id_invoice_payment_id_fk" FOREIGN KEY ("invoice_payment_id") REFERENCES "public"."invoice_payment"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_sp_date_idx" ON "expense" USING btree ("sp_id","date","id");--> statement-breakpoint
CREATE INDEX "expense_category_idx" ON "expense" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_line_uq" ON "expense" USING btree ("statement_line_id") WHERE statement_line_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "expense_category_firm_idx" ON "expense_category" USING btree ("firm_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_category_seed_uq" ON "expense_category" USING btree ("firm_id","seed_key") WHERE seed_key IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "income_entry_number_uq" ON "income_entry" USING btree ("sp_id","year","entry_number");--> statement-breakpoint
CREATE UNIQUE INDEX "income_entry_payment_uq" ON "income_entry" USING btree ("invoice_payment_id") WHERE status = 'ACTIVE' AND invoice_payment_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "income_entry_sp_date_idx" ON "income_entry" USING btree ("sp_id","posted_at","id");--> statement-breakpoint
CREATE INDEX "income_entry_invoice_idx" ON "income_entry" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "income_entry_line_idx" ON "income_entry" USING btree ("statement_line_id");
--> statement-breakpoint
-- Row level security for the ledger slice (tech spec 03 §3.2): firm layer, then the SP restriction.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['income_entry', 'expense'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Categories are firm-level: a null sp_id is shared by every SP of the firm, so an SP session still sees those rows.
ALTER TABLE expense_category ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE expense_category FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY firm_isolation ON expense_category USING (firm_id = app_firm_id());
--> statement-breakpoint
CREATE POLICY sp_restriction ON expense_category AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id IS NULL OR sp_id = app_sp_id());
