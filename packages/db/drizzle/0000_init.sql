CREATE TABLE "account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firm" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"require_2fa" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firm_member" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	CONSTRAINT "firm_member_role_chk" CHECK (role IN ('OWNER','ACCOUNTANT')),
	CONSTRAINT "firm_member_status_chk" CHECK (status IN ('INVITED','ACTIVE','DISABLED'))
);
--> statement-breakpoint
CREATE TABLE "sp" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"owner_name" text NOT NULL,
	"jib" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	CONSTRAINT "sp_id_firm_uq" UNIQUE("id","firm_id")
);
--> statement-breakpoint
CREATE TABLE "sp_assignment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"user_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sp_user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"country" char(2) NOT NULL,
	"type" text NOT NULL,
	"tax_id" text,
	"pdv_number" text,
	"email" text,
	"phone" text,
	"address" text,
	"city" text,
	"postal_code" text,
	"default_currency" char(3),
	"document_language" text NOT NULL,
	"number_format" text NOT NULL,
	"payment_terms_days" integer,
	"default_income_column" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	CONSTRAINT "customer_type_chk" CHECK (type IN ('DOMESTIC_COMPANY','DOMESTIC_PERSON','FOREIGN')),
	CONSTRAINT "customer_language_chk" CHECK (document_language IN ('ba','en')),
	CONSTRAINT "customer_number_format_chk" CHECK (number_format IN ('BA','EN')),
	CONSTRAINT "customer_income_column_chk" CHECK (default_income_column IS NULL OR default_income_column IN ('services','goods','products','other')),
	CONSTRAINT "customer_terms_chk" CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365)
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"firm_id" uuid NOT NULL,
	"sp_id" uuid,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"before" jsonb,
	"after" jsonb,
	"source" text NOT NULL,
	"request_id" text
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_member" ADD CONSTRAINT "firm_member_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm_member" ADD CONSTRAINT "firm_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_assignment" ADD CONSTRAINT "sp_assignment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_assignment" ADD CONSTRAINT "sp_assignment_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_user" ADD CONSTRAINT "sp_user_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sp_user" ADD CONSTRAINT "sp_user_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_sp_id_firm_id_sp_id_firm_id_fk" FOREIGN KEY ("sp_id","firm_id") REFERENCES "public"."sp"("id","firm_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_member_firm_user_uq" ON "firm_member" USING btree ("firm_id","user_id");--> statement-breakpoint
CREATE INDEX "firm_member_user_idx" ON "firm_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sp_firm_idx" ON "sp" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sp_assignment_sp_user_uq" ON "sp_assignment" USING btree ("sp_id","user_id");--> statement-breakpoint
CREATE INDEX "sp_assignment_user_idx" ON "sp_assignment" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sp_user_user_uq" ON "sp_user" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sp_user_sp_idx" ON "sp_user" USING btree ("sp_id");--> statement-breakpoint
CREATE INDEX "customer_sp_name_idx" ON "customer" USING btree ("firm_id","sp_id","name","id");--> statement-breakpoint
CREATE INDEX "customer_sp_tax_idx" ON "customer" USING btree ("sp_id","tax_id");--> statement-breakpoint
CREATE INDEX "customer_sp_name_key_idx" ON "customer" USING btree ("sp_id","country","name_key");--> statement-breakpoint
CREATE INDEX "audit_event_firm_at_idx" ON "audit_event" USING btree ("firm_id","at");--> statement-breakpoint
CREATE INDEX "audit_event_entity_idx" ON "audit_event" USING btree ("entity","entity_id");