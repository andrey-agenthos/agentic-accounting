CREATE TABLE "sp_tax_advance" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"valid_from_month" text NOT NULL,
	"note" text,
	CONSTRAINT "sp_tax_advance_amount_chk" CHECK (amount >= 0),
	CONSTRAINT "sp_tax_advance_month_chk" CHECK (valid_from_month ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "status" text DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "storno_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expense_category" ADD COLUMN "deductible_share" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "sp_tax_advance" ADD CONSTRAINT "sp_tax_advance_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sp_tax_advance_sp_from_uq" ON "sp_tax_advance" USING btree ("sp_id","valid_from_month");--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_status_chk" CHECK (status IN ('ACTIVE','STORNO'));--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_share_chk" CHECK (deductible_share IS NULL OR (deductible_share >= 0 AND deductible_share <= 1));--> statement-breakpoint
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_book_column_chk" CHECK (book_column IS NULL OR book_column IN ('GOODS','MATERIAL','PERSONAL','PRODUCTION_SERVICES','OTHER','FINANCIAL','DEPRECIATION','INVENTORY_SHORTAGE'));--> statement-breakpoint
ALTER TABLE "sp_tax_advance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sp_tax_advance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "sp_tax_advance" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "sp_tax_advance" AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());
