ALTER TABLE "match_rule" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "match_rule" ADD COLUMN "system_category" text;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "statement_line" ADD COLUMN "system_category" text;--> statement-breakpoint
ALTER TABLE "match_rule" ADD CONSTRAINT "match_rule_category_id_expense_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line" ADD CONSTRAINT "statement_line_category_id_expense_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_category"("id") ON DELETE no action ON UPDATE no action;