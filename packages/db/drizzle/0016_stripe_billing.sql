CREATE TABLE "billing_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_invoice" ADD COLUMN "provider_url" text;--> statement-breakpoint
ALTER TABLE "billing_event" ADD CONSTRAINT "billing_event_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_event_provider_event_uq" ON "billing_event" USING btree ("provider","event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoice_provider_ref_uq" ON "billing_invoice" USING btree ("firm_id","provider_ref") WHERE provider_ref IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_provider_customer_uq" ON "subscription" USING btree ("provider_customer_ref") WHERE provider_customer_ref IS NOT NULL;--> statement-breakpoint
CREATE INDEX "subscription_provider_sub_idx" ON "subscription" USING btree ("provider_subscription_ref") WHERE provider_subscription_ref IS NOT NULL;
--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm-level table, firm policy; SP users have no business with it.
ALTER TABLE "billing_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "billing_event" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "billing_event" AS RESTRICTIVE USING (app_sp_id() IS NULL);
