CREATE TABLE "month_filing" (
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
	"filed_on" date NOT NULL,
	CONSTRAINT "month_filing_kind_chk" CHECK (kind IN ('INCOME_TAX','CONTRIBUTIONS')),
	CONSTRAINT "month_filing_period_chk" CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "month_filing" ADD CONSTRAINT "month_filing_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "month_filing_sp_period_kind_uq" ON "month_filing" USING btree ("sp_id","period","kind");--> statement-breakpoint
CREATE INDEX "month_filing_firm_period_idx" ON "month_filing" USING btree ("firm_id","period");--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer plus the restrictive SP layer, as `obligation`.
ALTER TABLE "month_filing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "month_filing" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "month_filing" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "month_filing" AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());
