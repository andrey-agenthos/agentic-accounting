ALTER TABLE "bank_account" ALTER COLUMN "account_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ALTER COLUMN "account_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "kind" text DEFAULT 'DOMESTIC' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "bank_address" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "swift" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "intermediary_bank_name" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "intermediary_bank_address" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "intermediary_swift" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "kind" text DEFAULT 'DOMESTIC' NOT NULL;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "bank_address" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "swift" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "intermediary_bank_name" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "intermediary_bank_address" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "intermediary_swift" text;--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD COLUMN "currency" char(3) DEFAULT 'BAM' NOT NULL;--> statement-breakpoint
-- Backfill (business 11.7): an existing account in a foreign currency is a foreign account.
UPDATE "bank_account" SET "kind" = 'FOREIGN' WHERE "currency" <> 'BAM';--> statement-breakpoint
CREATE UNIQUE INDEX "bank_account_sp_iban_uq" ON "bank_account" USING btree ("sp_id","iban","currency") WHERE iban IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_bank_account_iban_uq" ON "firm_bank_account" USING btree ("firm_id","iban") WHERE iban IS NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_kind_chk" CHECK ((kind = 'DOMESTIC' AND account_number IS NOT NULL AND currency = 'BAM') OR (kind = 'FOREIGN' AND currency <> 'BAM' AND (iban IS NOT NULL OR account_number IS NOT NULL)));--> statement-breakpoint
ALTER TABLE "firm_bank_account" ADD CONSTRAINT "firm_bank_account_kind_chk" CHECK ((kind = 'DOMESTIC' AND account_number IS NOT NULL AND currency = 'BAM') OR (kind = 'FOREIGN' AND currency <> 'BAM' AND iban IS NOT NULL));