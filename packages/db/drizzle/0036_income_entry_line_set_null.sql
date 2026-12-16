ALTER TABLE "income_entry" DROP CONSTRAINT "income_entry_statement_line_id_statement_line_id_fk";
--> statement-breakpoint
ALTER TABLE "income_entry" ADD CONSTRAINT "income_entry_statement_line_id_statement_line_id_fk" FOREIGN KEY ("statement_line_id") REFERENCES "public"."statement_line"("id") ON DELETE set null ON UPDATE no action;