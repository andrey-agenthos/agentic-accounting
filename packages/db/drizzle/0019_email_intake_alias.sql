ALTER TABLE "email_intake" RENAME COLUMN "address_token" TO "alias";--> statement-breakpoint
DROP INDEX "email_intake_token_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "email_intake_alias_uq" ON "email_intake" USING btree ("alias");--> statement-breakpoint
ALTER TABLE "email_intake" ADD CONSTRAINT "email_intake_alias_chk" CHECK (alias ~ '^[a-z0-9]([a-z0-9-]{1,30})[a-z0-9]$');