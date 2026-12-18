CREATE TABLE "obligation_payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"paid_on" date NOT NULL,
	"source" text NOT NULL,
	"statement_line_id" uuid,
	"note" text,
	"allocation_id" uuid,
	CONSTRAINT "obligation_payment_source_chk" CHECK (source IN ('MANUAL','STATEMENT')),
	CONSTRAINT "obligation_payment_amount_chk" CHECK (amount > 0)
);
--> statement-breakpoint
ALTER TABLE "firm_settings" ADD COLUMN "fees_accountants_see_collection" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "obligation_payment" ADD CONSTRAINT "obligation_payment_obligation_id_obligation_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."obligation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "obligation_payment" ADD CONSTRAINT "obligation_payment_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "obligation_payment_obligation_idx" ON "obligation_payment" USING btree ("obligation_id");--> statement-breakpoint
CREATE INDEX "obligation_payment_sp_paid_idx" ON "obligation_payment" USING btree ("sp_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "obligation_payment_line_uq" ON "obligation_payment" USING btree ("obligation_id","statement_line_id") WHERE statement_line_id IS NOT NULL;--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm layer plus the restrictive SP layer, as `obligation`.
ALTER TABLE "obligation_payment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "obligation_payment" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "obligation_payment" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "obligation_payment" AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());--> statement-breakpoint
-- Backfill (tech 16.2): one row per fee charge already paid, so the history starts equal to `paid_amount`. The migration
-- runs as the table owner with no firm set, so forced RLS is lifted for this transaction only (as 0029); otherwise the
-- insert sees no rows. Safe to run again: charges that already have a payment are skipped.
ALTER TABLE "obligation" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "obligation_payment" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "obligation_payment" (id, firm_id, sp_id, obligation_id, amount, paid_on, source, statement_line_id)
SELECT gen_random_uuid(), o.firm_id, o.sp_id, o.id, o.paid_amount, coalesce(o.paid_on, o.updated_at::date), coalesce(o.paid_via, 'MANUAL'), o.statement_line_id
FROM "obligation" o WHERE o.kind = 'SERVICE_FEE' AND o.paid_amount > 0
  AND NOT EXISTS (SELECT 1 FROM "obligation_payment" p WHERE p.obligation_id = o.id);--> statement-breakpoint
ALTER TABLE "obligation" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "obligation_payment" FORCE ROW LEVEL SECURITY;
