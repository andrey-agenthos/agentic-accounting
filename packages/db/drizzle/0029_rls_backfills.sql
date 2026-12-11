-- The backfills of 0026, 0027 and 0028 ran as the table owner under FORCE ROW LEVEL SECURITY with no firm set, so
-- they saw no rows and changed nothing on a database that already had data. They are run again here with forced RLS
-- lifted for this transaction only; each is safe to run on a database where they already worked.
ALTER TABLE "sp" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sp_regime_period" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expense" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_counter" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- 0026: every SP has at least one dated category period.
INSERT INTO "sp_regime_period" ("id", "firm_id", "sp_id", "tax_regime", "pdv_status", "pdv_number", "valid_from")
SELECT gen_random_uuid(), s."firm_id", s."id", s."tax_regime", s."pdv_status", s."pdv_number", coalesce(s."registration_date", s."created_at"::date)
FROM "sp" s WHERE NOT EXISTS (SELECT 1 FROM "sp_regime_period" p WHERE p."sp_id" = s."id");--> statement-breakpoint
-- 0027: invoices from before PDV are all base, no VAT. Only rows the 0027 defaults left at zero.
UPDATE "invoice" SET "total_net" = "total", "total_vat" = 0, "total_vat_bam" = CASE WHEN "total_bam" IS NULL THEN NULL ELSE 0 END
WHERE "total_net" = 0 AND "total_vat" = 0 AND "total" <> 0;--> statement-breakpoint
-- 0028: number the expenses that have no book number, after any number already given in their SP and year.
WITH last AS (
  SELECT sp_id, book_year AS y, max(book_number) AS m FROM expense WHERE book_number IS NOT NULL GROUP BY sp_id, book_year
), n AS (
  SELECT e.id, extract(year FROM e.date)::int AS y,
    coalesce(l.m, 0) + row_number() OVER (PARTITION BY e.sp_id, extract(year FROM e.date) ORDER BY e.date, e.created_at, e.id) AS rn
  FROM expense e LEFT JOIN last l ON l.sp_id = e.sp_id AND l.y = extract(year FROM e.date)::int
  WHERE e.book_number IS NULL
)
UPDATE expense e SET book_year = n.y, book_number = n.rn FROM n WHERE n.id = e.id;--> statement-breakpoint
INSERT INTO book_counter (firm_id, sp_id, book, year, last_number)
SELECT firm_id, sp_id, 'KR', book_year, max(book_number) FROM expense WHERE book_number IS NOT NULL GROUP BY firm_id, sp_id, book_year
ON CONFLICT (sp_id, book, year) DO UPDATE SET last_number = greatest(book_counter.last_number, excluded.last_number);--> statement-breakpoint
ALTER TABLE "sp" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sp_regime_period" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expense" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_counter" FORCE ROW LEVEL SECURITY;
