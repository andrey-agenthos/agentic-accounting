CREATE TABLE "book_counter" (
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"book" text NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "book_counter_sp_id_book_year_pk" PRIMARY KEY("sp_id","book","year"),
	CONSTRAINT "book_counter_book_chk" CHECK (book IN ('KR','KSS'))
);
--> statement-breakpoint
CREATE TABLE "fixed_asset" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"name" text NOT NULL,
	"inventory_number" text,
	"acquired_on" date NOT NULL,
	"document_number" text,
	"document_date" date,
	"value" numeric(14, 2) NOT NULL,
	"opening_depreciation" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"useful_life_years" integer NOT NULL,
	"rate" numeric(6, 2) NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"disposed_on" date,
	"sale_value" numeric(14, 2),
	"expense_id" uuid,
	"supplier_invoice_id" uuid,
	"note" text,
	CONSTRAINT "fixed_asset_status_chk" CHECK (status IN ('ACTIVE','DISPOSED')),
	CONSTRAINT "fixed_asset_values_chk" CHECK (value > 0 AND opening_depreciation >= 0 AND opening_depreciation <= value AND useful_life_years > 0 AND rate > 0 AND rate <= 100),
	CONSTRAINT "fixed_asset_disposal_chk" CHECK ((status = 'DISPOSED') = (disposed_on IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "fixed_asset_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"book_number" integer NOT NULL,
	"entry_date" date NOT NULL,
	"acquisition_value" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"rate" numeric(6, 2),
	"depreciation" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"accumulated" numeric(14, 2) NOT NULL,
	"written_down" numeric(14, 2) NOT NULL,
	"sale_value" numeric(14, 2),
	"gain" numeric(14, 2),
	"kr_number" integer,
	CONSTRAINT "fixed_asset_entry_kind_chk" CHECK (kind IN ('OPENING','ACQUISITION','DEPRECIATION','DISPOSAL'))
);
--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "book_column" text;--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "vat_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "book_year" integer;--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "book_number" integer;--> statement-breakpoint
ALTER TABLE "expense" ADD COLUMN "supplier_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "expense_category" ADD COLUMN "book_column" text;--> statement-breakpoint
ALTER TABLE "book_counter" ADD CONSTRAINT "book_counter_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_asset" ADD CONSTRAINT "fixed_asset_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_asset_entry" ADD CONSTRAINT "fixed_asset_entry_asset_id_fixed_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."fixed_asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_asset_entry" ADD CONSTRAINT "fixed_asset_entry_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixed_asset_sp_idx" ON "fixed_asset" USING btree ("sp_id","acquired_on");--> statement-breakpoint
CREATE INDEX "fixed_asset_entry_sp_year_idx" ON "fixed_asset_entry" USING btree ("sp_id","year","book_number");--> statement-breakpoint
CREATE INDEX "fixed_asset_entry_asset_idx" ON "fixed_asset_entry" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "expense_supplier_invoice_idx" ON "expense" USING btree ("supplier_invoice_id");--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_book_column_chk" CHECK (book_column IS NULL OR book_column IN ('GOODS','MATERIAL','PERSONAL','PRODUCTION_SERVICES','OTHER','FINANCIAL','DEPRECIATION','INVENTORY_SHORTAGE'));--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_supplier_invoice_fk" FOREIGN KEY ("supplier_invoice_id") REFERENCES "supplier_invoice"("id") ON DELETE SET NULL;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['book_counter', 'fixed_asset', 'fixed_asset_entry'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- The next number of a book (business 26.6, 26.8): one counter row per SP, book and year; never reused.
CREATE FUNCTION next_book_number(p_firm uuid, p_sp uuid, p_book text, p_year int) RETURNS int LANGUAGE sql AS $$
  INSERT INTO book_counter (firm_id, sp_id, book, year, last_number) VALUES (p_firm, p_sp, p_book, p_year, 1)
  ON CONFLICT (sp_id, book, year) DO UPDATE SET last_number = book_counter.last_number + 1
  RETURNING last_number
$$;
--> statement-breakpoint
-- Every expense gets its expense-book number when it is created, whatever path creates it (manual, statement, document).
CREATE FUNCTION expense_book_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.book_number IS NULL THEN
    NEW.book_year := extract(year FROM NEW.date)::int;
    NEW.book_number := next_book_number(NEW.firm_id, NEW.sp_id, 'KR', NEW.book_year);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER expense_book_number BEFORE INSERT ON expense FOR EACH ROW EXECUTE FUNCTION expense_book_number();
--> statement-breakpoint
-- Backfill: number the existing expenses by date, then creation, and set the counters.
WITH n AS (
  SELECT id, extract(year FROM date)::int AS y, row_number() OVER (PARTITION BY sp_id, extract(year FROM date) ORDER BY date, created_at, id) AS rn FROM expense
)
UPDATE expense e SET book_year = n.y, book_number = n.rn FROM n WHERE n.id = e.id;
--> statement-breakpoint
INSERT INTO book_counter (firm_id, sp_id, book, year, last_number)
SELECT firm_id, sp_id, 'KR', book_year, max(book_number) FROM expense WHERE book_number IS NOT NULL GROUP BY firm_id, sp_id, book_year;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION next_book_number(uuid, uuid, text, int) TO app_user, app_system;
