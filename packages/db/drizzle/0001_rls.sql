-- Row level security, helper functions, search index and audit protection (tech spec 03 §3.2–3.6).
-- Roles and extensions come from bootstrap/00-roles.sql; this file only uses them.

CREATE FUNCTION app_firm_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.firm_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_sp_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.sp_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;
--> statement-breakpoint

-- Bosnian alphabet order for sorting (c < č < ć < d < đ ... s < š ... z < ž); the C locale would put them after z.
CREATE COLLATION sp_text (provider = icu, locale = 'bs');
--> statement-breakpoint

-- Firm layer on every table that carries firm_id.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['firm_member', 'sp', 'sp_assignment', 'sp_user', 'customer', 'audit_event'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY firm_isolation ON %I USING (firm_id = app_firm_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- The tenant root itself.
ALTER TABLE firm ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE firm FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY firm_isolation ON firm USING (id = app_firm_id());
--> statement-breakpoint

-- Restrictive second layer: bites only when app.sp_id is set (sp_user sessions).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sp_assignment', 'sp_user', 'customer', 'audit_event'] LOOP
    EXECUTE format('CREATE POLICY sp_restriction ON %I AS RESTRICTIVE USING (app_sp_id() IS NULL OR sp_id = app_sp_id())', t);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY sp_restriction ON sp AS RESTRICTIVE USING (app_sp_id() IS NULL OR id = app_sp_id());
--> statement-breakpoint
-- Firm membership is not an SP user's business.
CREATE POLICY sp_restriction ON firm_member AS RESTRICTIVE USING (app_sp_id() IS NULL);
--> statement-breakpoint

-- Resolving "who is this user" happens before a firm is chosen: read-only lookup of the user's own rows.
CREATE POLICY self_lookup ON firm_member FOR SELECT USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY self_lookup ON sp_user FOR SELECT USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY self_lookup ON firm FOR SELECT USING (
  EXISTS (SELECT 1 FROM firm_member m WHERE m.firm_id = firm.id AND m.user_id = app_user_id())
  OR EXISTS (SELECT 1 FROM sp_user u WHERE u.firm_id = firm.id AND u.user_id = app_user_id())
);
--> statement-breakpoint

-- Customer search: unaccented, lower-cased, trigram (tech spec 03 §3.8). The list compiler uses the same expression.
CREATE INDEX customer_search_idx ON customer USING gin (
  f_unaccent(lower(name || ' ' || coalesce(tax_id, '') || ' ' || coalesce(email, '') || ' ' || coalesce(city, ''))) gin_trgm_ops
);
--> statement-breakpoint

-- Audit: append only.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_event FROM app_user, app_system;
--> statement-breakpoint
CREATE FUNCTION audit_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_event is append-only'; END $$;
--> statement-breakpoint
CREATE TRIGGER audit_event_no_update BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW EXECUTE FUNCTION audit_event_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON audit_event FOR EACH STATEMENT EXECUTE FUNCTION audit_event_append_only();
