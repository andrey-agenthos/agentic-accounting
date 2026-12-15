CREATE TABLE "kpo_opening_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"part" text NOT NULL,
	"party" text NOT NULL,
	"document_number" text NOT NULL,
	"document_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"settled_on" date,
	CONSTRAINT "kpo_opening_item_part_chk" CHECK (part IN ('RECEIVABLE','PAYABLE')),
	CONSTRAINT "kpo_opening_item_amount_chk" CHECK (amount > 0),
	CONSTRAINT "kpo_opening_item_settled_chk" CHECK (settled_on IS NULL OR settled_on >= document_date)
);
--> statement-breakpoint
ALTER TABLE "supplier_invoice" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "kpo_opening_item" ADD CONSTRAINT "kpo_opening_item_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kpo_opening_item_sp_idx" ON "kpo_opening_item" USING btree ("sp_id","part");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoice_document_uq" ON "supplier_invoice" USING btree ("document_id");--> statement-breakpoint
ALTER TABLE "kpo_opening_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "kpo_opening_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "kpo_opening_item" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "kpo_opening_item" AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());
