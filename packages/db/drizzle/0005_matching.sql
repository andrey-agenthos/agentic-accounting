CREATE TABLE "match_ai_call" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"model" text NOT NULL,
	"line_count" integer NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	"outcome" text NOT NULL,
	CONSTRAINT "match_ai_call_outcome_chk" CHECK (outcome IN ('OK','INVALID','ERROR','TIMEOUT'))
);
--> statement-breakpoint
CREATE TABLE "match_effect" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"target_id" uuid,
	"amount" numeric(14, 2),
	CONSTRAINT "match_effect_kind_chk" CHECK (kind IN ('INVOICE_PAYMENT'))
);
--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "written_off_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_payment" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "amount_min" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "amount_max" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "confirmed_by" uuid;--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "review_type" text;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "ask_sp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "ai_unavailable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "allocations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "match_ai_call" ADD CONSTRAINT "match_ai_call_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_effect" ADD CONSTRAINT "match_effect_line_id_statement_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."statement_line"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_effect" ADD CONSTRAINT "match_effect_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_ai_call_firm_idx" ON "match_ai_call" USING btree ("firm_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "match_effect_uq" ON "match_effect" USING btree ("line_id","kind","entity_id");--> statement-breakpoint
CREATE INDEX "match_effect_line_idx" ON "match_effect" USING btree ("line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_payment_line_uq" ON "invoice_payment" USING btree ("line_id","invoice_id") WHERE line_id IS NOT NULL;--> statement-breakpoint
-- Row level security for the matching slice (tech spec 03 §3.2): firm layer plus the restrictive SP layer.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['match_effect', 'match_ai_call'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
