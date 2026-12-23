-- Data of the demo firm only ("Računovodstveni biro Demo", the fixed id of the dev seed): November 2026 is brought to
-- 8 open tasks in "Čeka vas" (4 missing statements, 4 entrepreneurs with missing data), asked for by the owner of the
-- product on 2026-12-23. Only the firm owned by the demo account
-- demo@tabula.ba is changed, and only on production:
-- every step needs a line that exists there (01a27335-21e8-7561-917b-e8b8a8ab0d67), so local, test and e2e databases are left alone.
-- To take it back: "Vrati u pregled" on the lines (decided_by 'system', decided_at 2026-12-23 00:00 UTC),
-- and delete the statements and uploads
-- with provider_job_id 'demo-open-work-0042' and the filings created at the same instant.
-- Forced RLS is lifted for this transaction only, as in 0029: the owner would otherwise see no rows.
ALTER TABLE "statement_upload" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement_line" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "month_filing" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "firm_member" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- An empty, booked November statement on the last BAM account, for everyone but Krajina Prevoz, Kafe Bastion, Cvjećara Ruža
-- and Bager usluge Tadić, whose statements stay missing.
WITH last AS (
  SELECT DISTINCT ON (s.sp_id) s.firm_id, s.sp_id, s.bank_account_id, s.bank_name, s.account_number, s.iban, s.currency, s.closing_balance
  FROM "statement" s
  WHERE s.firm_id = '00000000-0000-7000-8000-00000000f001' AND s.status IN ('PARSED','BOOKED') AND s.currency = 'BAM'
    AND s.sp_id BETWEEN '00000000-0000-7000-8000-000000000001' AND '00000000-0000-7000-8000-000000000024'
    AND s.sp_id NOT IN ('00000000-0000-7000-8000-000000000003','00000000-0000-7000-8000-000000000004','00000000-0000-7000-8000-000000000013','00000000-0000-7000-8000-000000000015')
    AND EXISTS (SELECT 1 FROM "firm_member" m JOIN "user" u ON u.id = m.user_id WHERE m.firm_id = '00000000-0000-7000-8000-00000000f001' AND m.role = 'OWNER' AND u.email = 'demo@tabula.ba')
    AND EXISTS (SELECT 1 FROM "statement_line" g WHERE g.id = '01a27335-21e8-7561-917b-e8b8a8ab0d67')
    AND NOT EXISTS (SELECT 1 FROM "statement" x WHERE x.sp_id = s.sp_id AND x.status IN ('PARSED','BOOKED') AND x.period_to >= '2026-11-30')
  ORDER BY s.sp_id, s.period_to DESC, s.id
), named AS (
  SELECT last.*, gen_random_uuid() AS upload_id, 'Izvod_' || account_number || '_2026-11.pdf' AS file_name FROM last
), up AS (
  INSERT INTO "statement_upload" ("id","firm_id","sp_id","file_name","storage_key","size_bytes","status","provider_job_id","attempts","queued_at","started_at","finished_at","statement_count","source")
  SELECT upload_id, firm_id, sp_id, file_name, firm_id || '/' || sp_id || '/statements/2026-11/' || upload_id || '.pdf', 0, 'COMPLETED', 'demo-open-work-0042', 1,
    '2026-12-23 00:00:00+00', '2026-12-23 00:00:00+00', '2026-12-23 00:00:00+00', 1, 'UPLOAD' FROM named
  RETURNING "id"
)
INSERT INTO "statement" ("id","firm_id","sp_id","upload_id","bank_account_id","file_name","bank_name","account_number","iban","statement_number","period_from","period_to","currency",
  "opening_balance","closing_balance","total_in","total_out","line_count","status","booked_at","duplicate_check")
SELECT gen_random_uuid(), n.firm_id, n.sp_id, up.id, n.bank_account_id, n.file_name, n.bank_name, n.account_number, n.iban, '11/2026', '2026-11-01', '2026-11-30', n.currency,
  n.closing_balance, n.closing_balance, 0, 0, 0, 'BOOKED', '2026-12-23 00:00:00+00', 'CLEAR'
FROM named n JOIN up ON up.id = n.upload_id;--> statement-breakpoint
-- The 1002 returns of November that were not marked as filed.
INSERT INTO "month_filing" ("id","firm_id","sp_id","period","kind","filed_on","created_at","updated_at")
SELECT gen_random_uuid(), o.firm_id, o.sp_id, '2026-11', 'CONTRIBUTIONS', '2026-12-18', '2026-12-23 00:00:00+00', '2026-12-23 00:00:00+00'
FROM (SELECT DISTINCT firm_id, sp_id FROM "statement"
  WHERE firm_id = '00000000-0000-7000-8000-00000000f001' AND sp_id IN ('00000000-0000-7000-8000-000000000005','00000000-0000-7000-8000-000000000011',
    '00000000-0000-7000-8000-000000000012','00000000-0000-7000-8000-000000000017','00000000-0000-7000-8000-000000000018','00000000-0000-7000-8000-000000000024')) o
WHERE EXISTS (SELECT 1 FROM "firm_member" m JOIN "user" u ON u.id = m.user_id WHERE m.firm_id = '00000000-0000-7000-8000-00000000f001' AND m.role = 'OWNER' AND u.email = 'demo@tabula.ba')
    AND EXISTS (SELECT 1 FROM "statement_line" g WHERE g.id = '01a27335-21e8-7561-917b-e8b8a8ab0d67')
  AND NOT EXISTS (SELECT 1 FROM "month_filing" f WHERE f.sp_id = o.sp_id AND f.period = '2026-11' AND f.kind = 'CONTRIBUTIONS');--> statement-breakpoint
-- The 32 lines that were open on 2026-12-23, with the columns the app writes on "Zanemari". An open line has no effects, so nothing is booked or undone.
UPDATE "statement_line" l SET "resolution" = 'IGNORED', "class" = 'IGNORE', "matched_customer_id" = NULL, "matched_invoice_id" = NULL, "allocations" = '[]'::jsonb,
  "decided_by" = 'system', "decided_at" = '2026-12-23 00:00:00+00', "applied_rule_id" = NULL, "review_type" = NULL, "ask_sp" = false, "confidence_band" = 'CERTAIN', "score" = 100,
  "version" = l."version" + 1, "updated_at" = now()
WHERE l.firm_id = '00000000-0000-7000-8000-00000000f001' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION')
  AND EXISTS (SELECT 1 FROM "firm_member" m JOIN "user" u ON u.id = m.user_id WHERE m.firm_id = '00000000-0000-7000-8000-00000000f001' AND m.role = 'OWNER' AND u.email = 'demo@tabula.ba')
  AND l.id IN (
    '01a29b3a-7ed4-7733-b8f8-1648af1fcdd3','01a29b39-5eb1-76ee-b1e0-1fb14250e266','01a29b39-5eb1-76ee-b1e0-20a225ec80ad','01a29b39-5eb1-76ee-b1e0-2474ceb006dc',
    '01a29b39-6ef0-7303-80e3-d13709b12db3','01a29b39-6ef1-747b-bcc8-13481d57f2de','01a27335-2233-70d0-bc94-f31ead4c311f','01a29c75-37c8-743f-a0c6-d735042a239b',
    '01a29c75-37c8-743f-a0c6-daf052514505','01a27335-2233-70d0-bc94-eda713db1e09','01a27335-2368-7132-8993-f4091d18be29','01a27335-2368-7132-8993-f012fdb70e96',
    '01a27335-21e8-7561-917b-e8b8a8ab0d67','01a27335-24c1-72b9-9948-52f5e795ec2c','01a27335-2313-755c-a16d-df6bc575cf39','01a27335-262b-7772-af0f-b7c37d447d20',
    '01a27335-248a-7314-851a-05ef3aa5a917','01a27335-24c1-72b9-9948-4d2cad7bf4bc','01a27335-2313-755c-a16d-d044127652d3','01a27335-21e8-7561-917b-d525579a49cf',
    '01a27335-21e8-7561-917b-dbd7c4da440e','01a27335-2313-755c-a16d-c86583f53de1','01a27335-2313-755c-a16d-ce8445492f15','01a27335-248a-7314-8519-fa1a7182c6d1',
    '01a27335-248a-7314-8519-fed6c4ff7296','01a27335-262b-7772-af0f-a69d5cf26ab0','01a27335-262b-7772-af0f-abd6e40926be','01a27335-262b-7772-af0f-ad16458f040a',
    '01a27335-248a-7314-8519-f733f5c55080','01a27335-2313-755c-a16d-c6d623d9c306','01a27335-21e8-7561-917b-cd9bf9958ff2','01a27335-248a-7314-8519-ecf43afd70d2');--> statement-breakpoint
ALTER TABLE "statement_upload" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement_line" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "month_filing" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "firm_member" FORCE ROW LEVEL SECURITY;
