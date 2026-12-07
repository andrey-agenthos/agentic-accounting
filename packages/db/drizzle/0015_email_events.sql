CREATE TABLE "email_event" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"provider_message_id" text,
	"recipients" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_suppression" (
	"address" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_suppression_reason_chk" CHECK ("email_suppression"."reason" IN ('BOUNCE','COMPLAINT'))
);
--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "obligation_email" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "invoice_email_provider_idx" ON "invoice_email" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "notification_provider_message_idx" ON "notification" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "obligation_email_provider_message_idx" ON "obligation_email" USING btree ("provider_message_id");
--> statement-breakpoint
-- Hand-written: the provider event log and the suppression list are platform-level (no firm), so there is no RLS policy to rely on.
-- Only the system role (the webhook handler and the send-time check) may touch them; the tenant role has no access at all.
REVOKE ALL ON "email_event", "email_suppression" FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "email_event", "email_suppression" TO app_system;
