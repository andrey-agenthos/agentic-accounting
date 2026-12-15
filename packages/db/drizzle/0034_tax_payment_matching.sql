ALTER TABLE "match_effect" DROP CONSTRAINT "match_effect_kind_chk";--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "revenue_code" text;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "tax_period_from" date;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "tax_period_to" date;--> statement-breakpoint
ALTER TABLE "match_effect" ADD COLUMN "details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "match_effect" ADD CONSTRAINT "match_effect_kind_chk" CHECK (kind IN ('INVOICE_PAYMENT','INCOME_REFUND','OBLIGATION_PAYMENT','OBLIGATION_CLAIM','EXPENSE'));