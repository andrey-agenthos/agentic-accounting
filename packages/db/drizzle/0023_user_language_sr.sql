ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_language_chk";--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_language_chk" CHECK (language IN ('ba','sr','en'));
