CREATE TABLE "email_intake" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"address_token" text NOT NULL,
	"auto_scan" boolean DEFAULT true NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"sync_state" text DEFAULT 'PENDING' NOT NULL,
	"sync_error" text,
	"synced_at" timestamp with time zone,
	"last_received_at" timestamp with time zone,
	CONSTRAINT "email_intake_sync_chk" CHECK (sync_state IN ('PENDING','SYNCED','FAILED'))
);
--> statement-breakpoint
CREATE TABLE "email_sender" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"sp_id" uuid,
	CONSTRAINT "email_sender_kind_chk" CHECK (kind IN ('EMAIL','DOMAIN','BLOCK'))
);
--> statement-breakpoint
ALTER TABLE "email_intake" ADD CONSTRAINT "email_intake_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sender" ADD CONSTRAINT "email_sender_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sender" ADD CONSTRAINT "email_sender_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_intake_firm_uq" ON "email_intake" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_intake_token_uq" ON "email_intake" USING btree ("address_token");--> statement-breakpoint
CREATE UNIQUE INDEX "email_sender_value_uq" ON "email_sender" USING btree ("firm_id","kind","value");--> statement-breakpoint
CREATE INDEX "email_sender_firm_idx" ON "email_sender" USING btree ("firm_id");
--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm-level tables, firm policy; SP users have no business with them.
ALTER TABLE "email_intake" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_intake" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "email_intake" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "email_intake" AS RESTRICTIVE USING (app_sp_id() IS NULL);--> statement-breakpoint
ALTER TABLE "email_sender" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_sender" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "email_sender" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "email_sender" AS RESTRICTIVE USING (app_sp_id() IS NULL);
