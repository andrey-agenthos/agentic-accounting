CREATE TABLE "sp_regime_period" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"tax_regime" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	CONSTRAINT "sp_regime_period_regime_chk" CHECK (tax_regime IN ('SMALL_LUMP_SUM','STANDARD'))
);
--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "tax_regime" text DEFAULT 'SMALL_LUMP_SUM' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "over_limit_since" date;--> statement-breakpoint
ALTER TABLE "invoice_line" ADD COLUMN "vat_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "deductible_share" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "income_entry" ADD COLUMN "book_type" text DEFAULT 'KPR' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_regime_period" ADD CONSTRAINT "sp_regime_period_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sp_regime_period_from_uq" ON "sp_regime_period" USING btree ("sp_id","valid_from");--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_tax_regime_chk" CHECK (tax_regime IN ('SMALL_LUMP_SUM','STANDARD'));--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_deductible_share_chk" CHECK (deductible_share IS NULL OR (deductible_share >= 0 AND deductible_share <= 1));--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_book_type_chk" CHECK (book_type IN ('KPR','KIF','KUF'));--> statement-breakpoint
-- Every existing SP starts in the small lump-sum regime, from its registration (or creation) date.
INSERT INTO "sp_regime_period" ("id", "firm_id", "sp_id", "tax_regime", "valid_from")
SELECT gen_random_uuid(), "firm_id", "id", 'SMALL_LUMP_SUM', coalesce("registration_date", "created_at"::date) FROM "sp";--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer plus the restrictive SP layer; SP-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sp_regime_period'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
