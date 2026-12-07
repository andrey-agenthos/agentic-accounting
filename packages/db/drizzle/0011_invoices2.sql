CREATE TABLE "invoice_email" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"to_addresses" jsonb NOT NULL,
	"cc_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subject" text NOT NULL,
	"status" text NOT NULL,
	"provider_id" text,
	"error" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_email_kind_chk" CHECK (kind IN ('INVOICE','REMINDER')),
	CONSTRAINT "invoice_email_status_chk" CHECK (status IN ('SENT','FAILED','BOUNCED'))
);
--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_type_chk";--> statement-breakpoint
ALTER TABLE "invoice" DROP CONSTRAINT "invoice_status_chk";--> statement-breakpoint
ALTER TABLE "match_effect" DROP CONSTRAINT "match_effect_kind_chk";--> statement-breakpoint
ALTER TABLE "income_entry" DROP CONSTRAINT "income_entry_source_chk";--> statement-breakpoint
ALTER TABLE "income_entry" DROP CONSTRAINT "income_entry_amounts_chk";--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "template" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "accent_color" text;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "payment_account_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "converted_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "proforma_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credit_of_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "credited_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "proforma_number_pattern" text DEFAULT 'P-{N}/{YYYY}' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "credit_note_number_pattern" text DEFAULT 'KO-{N}/{YYYY}' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "number_width" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "number_reset_yearly" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "show_bam_equivalent" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_settings" ADD COLUMN "show_payment_reference" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "income_entry" ADD COLUMN "credit_note_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice_email" ADD CONSTRAINT "invoice_email_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_email" ADD CONSTRAINT "invoice_email_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_email_invoice_idx" ON "invoice_email" USING btree ("invoice_id","sent_at");--> statement-breakpoint
CREATE INDEX "invoice_email_sp_month_idx" ON "invoice_email" USING btree ("firm_id","sent_at");--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_credit_note_id_invoice_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_credit_of_idx" ON "invoice" USING btree ("credit_of_invoice_id");--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_template_chk" CHECK (template IS NULL OR template IN ('classic','modern'));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_credit_chk" CHECK (credited_amount >= 0 AND (type = 'CREDIT_NOTE') = (credit_of_invoice_id IS NOT NULL));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_type_chk" CHECK (type IN ('INVOICE','PROFORMA','CREDIT_NOTE'));--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_status_chk" CHECK (status IN ('DRAFT','ISSUED','SENT','PARTIALLY_PAID','PAID','DECLINED','CANCELLED','CONVERTED','EXPIRED'));--> statement-breakpoint
UPDATE "sp_settings" SET "template" = 'classic' WHERE "template" NOT IN ('classic','modern');--> statement-breakpoint
ALTER TABLE "sp_settings" ADD CONSTRAINT "sp_settings_template_chk" CHECK (template IN ('classic','modern'));--> statement-breakpoint
ALTER TABLE "sp_settings" ADD CONSTRAINT "sp_settings_width_chk" CHECK (number_width BETWEEN 1 AND 9);--> statement-breakpoint
ALTER TABLE "match_effect" ADD CONSTRAINT "match_effect_kind_chk" CHECK (kind IN ('INVOICE_PAYMENT','INCOME_REFUND'));--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_source_chk" CHECK (source IN ('STATEMENT','MANUAL','INVOICE_MANUAL','CASH_REPORT','REFUND'));--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_amounts_chk" CHECK (source = 'REFUND' OR (products >= 0 AND goods >= 0 AND services >= 0 AND other >= 0 AND financial >= 0 AND pdv >= 0));
-- Existing numbers in the seed shape give their counter and year, so "next number" continues them (business 17.2.2).
UPDATE "invoice" SET "number_seq" = (regexp_match("number", '^[A-Za-z-]*(\d+)/(\d{4})$'))[1]::int, "number_year" = (regexp_match("number", '^[A-Za-z-]*(\d+)/(\d{4})$'))[2]::int
  WHERE "number" ~ '^[A-Za-z-]*\d+/\d{4}$' AND "number_seq" IS NULL;--> statement-breakpoint
-- Row level security for the invoice email log (same pattern as migration 0003): firm layer, then the SP restriction.
ALTER TABLE "invoice_email" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice_email" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "invoice_email" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "invoice_email" AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());
