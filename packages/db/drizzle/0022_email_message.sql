CREATE TABLE "email_message" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"vorxos_message_id" text NOT NULL,
	"from_address" text NOT NULL,
	"from_domain" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "email_message_status_chk" CHECK (status IN ('HELD','IMPORTED','REJECTED','DECLINED','EXPIRED'))
);
--> statement-breakpoint
ALTER TABLE "email_message" ADD CONSTRAINT "email_message_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_message_vorxos_uq" ON "email_message" USING btree ("vorxos_message_id");--> statement-breakpoint
CREATE INDEX "email_message_firm_status_idx" ON "email_message" USING btree ("firm_id","status","received_at");--> statement-breakpoint
-- Row level security (tech spec 03 §3.2): firm-level table, firm policy; SP users have no business with it. Forced like the others,
-- so the webhook writes inside a firm scope (`runInScope`) and never as the table owner.
ALTER TABLE "email_message" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_message" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY firm_isolation ON "email_message" USING (firm_id = app_firm_id());--> statement-breakpoint
CREATE POLICY sp_restriction ON "email_message" AS RESTRICTIVE USING (app_sp_id() IS NULL);
