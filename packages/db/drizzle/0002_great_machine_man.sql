CREATE TABLE "invitation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid,
	"kind" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"invited_by" uuid NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	CONSTRAINT "invitation_kind_chk" CHECK ((kind = 'MEMBER' AND sp_id IS NULL AND role IN ('OWNER','ACCOUNTANT')) OR (kind = 'SP_USER' AND sp_id IS NOT NULL AND role IS NULL)),
	CONSTRAINT "invitation_status_chk" CHECK (status IN ('PENDING','ACCEPTED','REVOKED'))
);
--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "activity_code" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "activity_type" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "registration_date" date;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "municipality" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "small_entrepreneur" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "jmbg" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "second_email" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "home_address" text;--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "monthly_fee" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_accepted_by_user_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_token_uq" ON "invitation" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "invitation_firm_idx" ON "invitation" USING btree ("firm_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_open_member_uq" ON "invitation" USING btree ("firm_id","email") WHERE kind = 'MEMBER' AND status = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_open_sp_uq" ON "invitation" USING btree ("sp_id") WHERE kind = 'SP_USER' AND status = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "sp_firm_jib_uq" ON "sp" USING btree ("firm_id","jib") WHERE jib IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sp_user_sp_uq" ON "sp_user" USING btree ("sp_id");--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_status_chk" CHECK (status IN ('DRAFT','ACTIVE','PAUSED','CLOSED','ENDED'));--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_activity_type_chk" CHECK (activity_type IS NULL OR activity_type IN ('PRIMARY','SUPPLEMENTARY','ADDITIONAL'));
-- Row level security for the new tenant table (same pattern as migration 0001).
--> statement-breakpoint
ALTER TABLE invitation ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invitation FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY firm_isolation ON invitation USING (firm_id = app_firm_id());
--> statement-breakpoint
-- An SP user never sees member invitations (sp_id IS NULL) nor other SPs'.
CREATE POLICY sp_restriction ON invitation AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id());
