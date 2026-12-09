-- 0020 tried to mark existing firms as onboarded, but firm_settings has FORCE ROW LEVEL SECURITY and the owner role
-- is not exempt, so that UPDATE matched no rows. Lift the forced policy for the statement and restore it.
ALTER TABLE "firm_settings" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "firm_settings" SET "onboarding_completed_at" = now() WHERE "onboarding_completed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "firm_settings" FORCE ROW LEVEL SECURITY;
