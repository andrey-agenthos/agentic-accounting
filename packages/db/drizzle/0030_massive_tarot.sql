CREATE TABLE "access_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"firm_name" text NOT NULL,
	"city" text,
	"sp_count_band" text NOT NULL,
	"current_tool" text,
	"contact_channel" text NOT NULL,
	"message" text,
	"locale" text NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"consent_version" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"review_token_hash" text NOT NULL,
	"review_expires_at" timestamp with time zone NOT NULL,
	"signup_token_hash" text,
	"signup_expires_at" timestamp with time zone,
	"operator_note" text,
	"decided_at" timestamp with time zone,
	"registered_at" timestamp with time zone,
	"previous_declined_at" timestamp with time zone,
	CONSTRAINT "access_request_band_chk" CHECK ("access_request"."sp_count_band" IN ('1-10','11-30','31-60','61-100','100+')),
	CONSTRAINT "access_request_channel_chk" CHECK ("access_request"."contact_channel" IN ('PHONE','VIBER','WHATSAPP','EMAIL')),
	CONSTRAINT "access_request_status_chk" CHECK ("access_request"."status" IN ('PENDING','APPROVED','DECLINED','REGISTERED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "access_request_review_token_uq" ON "access_request" USING btree ("review_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "access_request_signup_token_uq" ON "access_request" USING btree ("signup_token_hash") WHERE signup_token_hash IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "access_request_open_email_uq" ON "access_request" USING btree ("email") WHERE status IN ('PENDING','APPROVED');--> statement-breakpoint
CREATE INDEX "access_request_status_updated_idx" ON "access_request" USING btree ("status","updated_at");--> statement-breakpoint
-- Hand-written: access requests are platform-level (no firm yet), so there is no RLS policy to rely on.
-- Only the system role (the access-requests service, the sign-up path and the CLI) may touch them; the tenant role has no access at all.
REVOKE ALL ON "access_request" FROM app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "access_request" TO app_system;
