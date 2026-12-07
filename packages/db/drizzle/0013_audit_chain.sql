CREATE TABLE "audit_chain_head" (
	"firm_id" uuid PRIMARY KEY NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_event_firm_seq_uq" ON "audit_event" USING btree ("firm_id","seq");
--> statement-breakpoint
-- Hand-written: a chained row carries seq, prev_hash and hash together. The audit_event RLS, append-only trigger and grants of 0001 cover the new columns.
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_chain_chk" CHECK ((seq IS NULL) = (hash IS NULL));
--> statement-breakpoint
-- Hand-written: the chain head is firm-isolated like the log itself (no SP layer: the writer needs the whole firm's head); app roles may read and write it.
ALTER TABLE "audit_chain_head" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_chain_head" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY firm_isolation ON "audit_chain_head" USING (firm_id = app_firm_id());
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "audit_chain_head" FROM app_user, app_system;
