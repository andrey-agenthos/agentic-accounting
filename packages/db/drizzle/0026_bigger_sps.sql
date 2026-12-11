ALTER TABLE "sp" ADD COLUMN "pdv_status" text DEFAULT 'NOT_IN_PDV' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "pdv_number" text;--> statement-breakpoint
ALTER TABLE "sp_regime_period" ADD COLUMN "pdv_status" text DEFAULT 'NOT_IN_PDV' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp_regime_period" ADD COLUMN "pdv_number" text;--> statement-breakpoint
ALTER TABLE "firm_settings" ADD COLUMN "income_book_version" text DEFAULT 'V1' NOT NULL;--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_pdv_status_chk" CHECK (pdv_status IN ('NOT_IN_PDV','IN_PDV'));--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_category_chk" CHECK (NOT (tax_regime = 'SMALL_LUMP_SUM' AND pdv_status = 'IN_PDV'));--> statement-breakpoint
ALTER TABLE "sp_regime_period" ADD CONSTRAINT "sp_regime_period_pdv_chk" CHECK (pdv_status IN ('NOT_IN_PDV','IN_PDV') AND NOT (tax_regime = 'SMALL_LUMP_SUM' AND pdv_status = 'IN_PDV'));--> statement-breakpoint
ALTER TABLE "firm_settings" ADD CONSTRAINT "firm_settings_income_book_version_chk" CHECK (income_book_version IN ('V1','V2'));--> statement-breakpoint
-- Business 26.1: every SP has at least one dated category period. Existing SPs are small and not in PDV (the
-- defaults above); an SP that somehow has no period gets one from its registration (or creation) date.
INSERT INTO "sp_regime_period" ("id", "firm_id", "sp_id", "tax_regime", "pdv_status", "valid_from")
SELECT gen_random_uuid(), s."firm_id", s."id", s."tax_regime", s."pdv_status", coalesce(s."registration_date", s."created_at"::date)
FROM "sp" s WHERE NOT EXISTS (SELECT 1 FROM "sp_regime_period" p WHERE p."sp_id" = s."id");
