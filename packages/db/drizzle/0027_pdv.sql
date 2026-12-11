CREATE TABLE "supplier_invoice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"supplier_name" text NOT NULL,
	"supplier_tax_id" text,
	"number" text NOT NULL,
	"invoice_date" date NOT NULL,
	"received_date" date NOT NULL,
	"due_date" date,
	"net_amount" numeric(14, 2) NOT NULL,
	"vat_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"vat_deductible" boolean DEFAULT true NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"note" text,
	CONSTRAINT "supplier_invoice_amounts_chk" CHECK (net_amount >= 0 AND vat_amount >= 0 AND total = net_amount + vat_amount)
);
--> statement-breakpoint
CREATE TABLE "vat_adjustment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "vat_adjustment_period_chk" CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "month_filing" DROP CONSTRAINT "month_filing_kind_chk";--> statement-breakpoint
ALTER TABLE "obligation" DROP CONSTRAINT "obligation_kind_chk";--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "total_net" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "total_vat" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "total_vat_bam" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD CONSTRAINT "supplier_invoice_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_adjustment" ADD CONSTRAINT "vat_adjustment_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_invoice_sp_received_idx" ON "supplier_invoice" USING btree ("sp_id","received_date");--> statement-breakpoint
CREATE UNIQUE INDEX "vat_adjustment_sp_period_uq" ON "vat_adjustment" USING btree ("sp_id","period");--> statement-breakpoint
ALTER TABLE "month_filing" ADD CONSTRAINT "month_filing_kind_chk" CHECK (kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT'));--> statement-breakpoint
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_kind_chk" CHECK (kind IN ('INCOME_TAX','CONTRIBUTIONS','VAT','SERVICE_FEE'));--> statement-breakpoint
-- Existing invoices are not in PDV: net = gross, no PDV.
UPDATE "invoice" SET "total_net" = "total", "total_vat" = 0, "total_vat_bam" = CASE WHEN "total_bam" IS NULL THEN NULL ELSE 0 END;--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer plus the restrictive SP layer; SP-owned tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_invoice', 'vat_adjustment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
