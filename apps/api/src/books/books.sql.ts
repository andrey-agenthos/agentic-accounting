import { KR_COLUMNS, KR_COLUMN_FIELDS } from '@sp/contracts';
import { sql, type FieldDef, type ListSpec, type SQL } from '@sp/db';

/**
 * The SQL sources of the bigger-SP books (business 26.6-26.8). Each is a subquery aliased `b` whose columns are the
 * list fields, so the list specs below are plain column references.
 */
const f = (def: FieldDef): FieldDef => ({ sortable: true, filterable: true, ...def });
const money = (col: string): FieldDef => f({ type: 'money', pgType: 'numeric', expr: sql.raw(`b.${col}`), currency: sql`'BAM'::text` });
const num = (col: string): FieldDef => f({ type: 'number', pgType: 'integer', expr: sql.raw(`b.${col}`) });
const date = (col: string): FieldDef => f({ type: 'date', pgType: 'date', expr: sql.raw(`b.${col}`) });
const text = (col: string): FieldDef => f({ type: 'text', pgType: 'text', expr: sql.raw(`b.${col}`), sortExpr: sql.raw(`lower(b.${col}) COLLATE sp_text`) });
const enumf = (col: string): FieldDef => f({ type: 'enum', pgType: 'text', expr: sql.raw(`b.${col}`) });

/* ---------------- Knjiga rashoda ---------------- */

/** Book column of an expense: its own, its category's, the config default of its system category or class, else "Ostalo". */
function columnExpr(defaults: Record<string, string>): SQL {
  const when = Object.entries(defaults)
    .filter(([, v]) => (KR_COLUMNS as readonly string[]).includes(v))
    .map(([k, v]) => (k.startsWith('SYS_') ? sql`WHEN e.system_category = ${k} THEN ${v}::text` : sql`WHEN e.class = ${k} THEN ${v}::text`));
  return sql`coalesce(e.book_column, c.book_column, CASE ${sql.join(when, sql` `)} ELSE 'OTHER' END)`;
}

export function krSource(spId: string, defaults: Record<string, string>): SQL {
  const per = KR_COLUMNS.map((k) => sql.raw(`CASE WHEN u.col = '${k}' THEN u.net ELSE 0::numeric END AS ${KR_COLUMN_FIELDS[k]}`));
  return sql`(
    SELECT u.id, u.kind, u.year, u.book_number, u.date, u.description, u.col AS "column", u.vat, u.expense_id, u.asset_id, u.storno,
      ${sql.join(per, sql`, `)},
      round(u.net * u.share, 2) AS recognized, u.net - round(u.net * u.share, 2) AS unrecognized
    FROM (
      SELECT e.id::text AS id, 'EXPENSE'::text AS kind, e.book_year AS year, e.book_number, e.date,
        e.title || coalesce(' · ' || e.supplier, '') AS description, ${columnExpr(defaults)} AS col,
        -- A storno row keeps its number and prints struck through with zero amounts (business 26.6).
        CASE WHEN e.status = 'STORNO' THEN 0::numeric ELSE coalesce(e.amount_bam, e.amount) - e.vat_amount END AS net,
        CASE WHEN e.status = 'STORNO' THEN 0::numeric ELSE e.vat_amount END AS vat,
        coalesce(e.deductible_share, c.deductible_share, 1) AS share,
        e.id AS expense_id, NULL::uuid AS asset_id, (e.status = 'STORNO') AS storno
      FROM expense e LEFT JOIN expense_category c ON c.id = e.category_id
      WHERE e.sp_id = ${spId} AND e.book_number IS NOT NULL
        -- Income tax is not an expense of the book; a fixed asset's purchase is not either, its depreciation is (26.6).
        AND e.class <> 'INCOME_TAX_PAYMENT' AND e.system_category IS DISTINCT FROM 'SYS_TAXES'
        AND NOT EXISTS (SELECT 1 FROM fixed_asset a WHERE a.expense_id = e.id)
      UNION ALL
      SELECT fe.id::text, 'DEPRECIATION', fe.year, fe.kr_number, fe.entry_date, a.name, 'DEPRECIATION',
        fe.depreciation, 0::numeric, 1::numeric, NULL::uuid, fe.asset_id, false
      FROM fixed_asset_entry fe JOIN fixed_asset a ON a.id = fe.asset_id
      WHERE fe.sp_id = ${spId} AND fe.kind = 'DEPRECIATION'
    ) u
  ) b`;
}

export const KR_LIST: ListSpec = {
  idExpr: sql`b.id::uuid`,
  searchExpr: sql`f_unaccent(lower(b.description))`,
  defaultSort: [{ field: 'date', direction: 'asc' }, { field: 'book_number', direction: 'asc' }],
  fields: {
    year: num('year'), book_number: num('book_number'), date: date('date'), description: text('description'),
    column: enumf('"column"'), kind: enumf('kind'), storno: f({ type: 'boolean', pgType: 'boolean', expr: sql.raw('b.storno') }),
    ...Object.fromEntries([...Object.values(KR_COLUMN_FIELDS), 'vat', 'recognized', 'unrecognized'].map((k) => [k, money(k)])),
  },
};

/* ---------------- Knjiga potraživanja i obaveza ---------------- */

/**
 * Every document and payment of both parts, all years: `open_after` and `open_total` are running sums over all time,
 * so a year's first row already carries the balance brought from earlier years.
 */
export function kpoSource(spId: string): SQL {
  // Rows of both parts: documents, payments, write-offs (business 12.2.5: closed by a statement decision, never income)
  // and the onboarding opening items with their settlement. Ids are uuids; a derived row gets an md5 uuid of its source.
  return sql`(
    SELECT r.*, extract(year FROM r.date)::int AS year,
      sum(r.amount - r.paid) OVER (PARTITION BY r.part, r.doc_id ORDER BY r.date, r.ord, r.id ROWS UNBOUNDED PRECEDING) AS open_after,
      sum(r.amount - r.paid) OVER (PARTITION BY r.part ORDER BY r.date, r.ord, r.id ROWS UNBOUNDED PRECEDING) AS open_total
    FROM (
      SELECT 'RECEIVABLE'::text AS part, 'DOCUMENT'::text AS kind, i.id::text AS id, i.id AS doc_id, i.issue_date AS date, 0 AS ord,
        coalesce(i.number, '') AS document_number, i.issue_date AS document_date, cu.name AS party,
        CASE WHEN i.type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * coalesce(i.total_bam, i.total) AS amount, 0::numeric AS paid,
        CASE WHEN i.type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * (coalesce(i.total_bam, i.total) - coalesce(i.total_vat_bam, i.total_vat)) AS net,
        CASE WHEN i.type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * coalesce(i.total_vat_bam, i.total_vat) AS vat,
        NULL::text AS statement_number,
        NULL::int AS book_number, coalesce(i.credit_of_invoice_id, i.id) AS invoice_id, NULL::uuid AS supplier_invoice_id, NULL::uuid AS opening_item_id
      FROM invoice i JOIN customer cu ON cu.id = i.customer_id
      WHERE i.sp_id = ${spId} AND i.type IN ('INVOICE', 'CREDIT_NOTE') AND i.status <> 'DRAFT' AND (i.status <> 'CANCELLED' OR i.credited_amount > 0)
      UNION ALL
      SELECT 'RECEIVABLE', 'PAYMENT', p.id::text, i.id, p.paid_on, 1, coalesce(i.number, ''), i.issue_date, cu.name,
        0::numeric, round(p.amount * coalesce(i.total_bam, i.total) / nullif(i.total, 0), 2), NULL::numeric, NULL::numeric,
        (SELECT st.statement_number FROM statement_line sl JOIN statement st ON st.id = sl.statement_id WHERE sl.id = p.line_id),
        (SELECT ie.entry_number FROM income_entry ie WHERE ie.invoice_payment_id = p.id AND ie.status = 'ACTIVE' LIMIT 1), i.id, NULL::uuid, NULL::uuid
      FROM invoice_payment p JOIN invoice i ON i.id = p.invoice_id JOIN customer cu ON cu.id = i.customer_id
      WHERE i.sp_id = ${spId} AND i.status <> 'DRAFT'
      UNION ALL
      SELECT 'RECEIVABLE', 'WRITE_OFF', md5(i.id::text || ':write_off')::uuid::text, i.id,
        coalesce(i.paid_at, (SELECT max(p.paid_on) FROM invoice_payment p WHERE p.invoice_id = i.id), i.issue_date), 2,
        coalesce(i.number, ''), i.issue_date, cu.name,
        0::numeric, round(i.written_off_amount * coalesce(i.total_bam, i.total) / nullif(i.total, 0), 2), NULL::numeric, NULL::numeric, NULL::text,
        NULL::int, i.id, NULL::uuid, NULL::uuid
      FROM invoice i JOIN customer cu ON cu.id = i.customer_id
      WHERE i.sp_id = ${spId} AND i.status <> 'DRAFT' AND i.written_off_amount > 0
      UNION ALL
      SELECT o.part, 'OPENING', o.id::text, o.id, o.document_date, 0, o.document_number, o.document_date, o.party,
        o.amount, 0::numeric, NULL::numeric, NULL::numeric, NULL::text, NULL::int, NULL::uuid, NULL::uuid, o.id
      FROM kpo_opening_item o WHERE o.sp_id = ${spId}
      UNION ALL
      SELECT o.part, 'PAYMENT', md5(o.id::text || ':settled')::uuid::text, o.id, o.settled_on, 1, o.document_number, o.document_date, o.party,
        0::numeric, o.amount, NULL::numeric, NULL::numeric, NULL::text, NULL::int, NULL::uuid, NULL::uuid, o.id
      FROM kpo_opening_item o WHERE o.sp_id = ${spId} AND o.settled_on IS NOT NULL
      UNION ALL
      SELECT 'PAYABLE', 'DOCUMENT', s.id::text, s.id, s.received_date, 0, s.number, s.invoice_date, s.supplier_name,
        s.total, 0::numeric, s.net_amount, s.vat_amount, NULL::text, NULL::int, NULL::uuid, s.id, NULL::uuid
      FROM supplier_invoice s WHERE s.sp_id = ${spId}
      UNION ALL
      SELECT 'PAYABLE', 'PAYMENT', e.id::text, s.id, e.date, 1, s.number, s.invoice_date, s.supplier_name,
        0::numeric, coalesce(e.amount_bam, e.amount), NULL::numeric, NULL::numeric,
        (SELECT st.statement_number FROM statement_line sl JOIN statement st ON st.id = sl.statement_id WHERE sl.id = e.statement_line_id),
        e.book_number, NULL::uuid, s.id, NULL::uuid
      FROM expense e JOIN supplier_invoice s ON s.id = e.supplier_invoice_id WHERE e.sp_id = ${spId} AND e.status = 'ACTIVE'
    ) r
  ) b`;
}

export const KPO_LIST: ListSpec = {
  idExpr: sql`b.id::uuid`,
  searchExpr: sql`f_unaccent(lower(b.party || ' ' || b.document_number))`,
  defaultSort: [{ field: 'date', direction: 'asc' }],
  fields: {
    year: num('year'), part: enumf('part'), kind: enumf('kind'), date: date('date'), document_number: text('document_number'), party: text('party'),
    amount: money('amount'), paid: money('paid'), open_after: money('open_after'), open_total: money('open_total'), net: money('net'), vat: money('vat'),
    statement_number: text('statement_number'),
  },
};

/* ---------------- Knjiga stalnih sredstava ---------------- */

export function kssSource(spId: string): SQL {
  return sql`(
    SELECT fe.id, fe.asset_id, fe.kind, fe.year, fe.book_number, fe.entry_date, a.name, a.inventory_number, a.useful_life_years,
      nullif(concat_ws(' · ', a.document_number, to_char(a.document_date, 'DD.MM.YYYY')), '') AS document,
      fe.acquisition_value, fe.rate::text AS rate, fe.depreciation, fe.accumulated, fe.written_down, fe.sale_value, fe.gain, fe.kr_number
    FROM fixed_asset_entry fe JOIN fixed_asset a ON a.id = fe.asset_id WHERE fe.sp_id = ${spId}
  ) b`;
}

export const KSS_LIST: ListSpec = {
  idExpr: sql`b.id::uuid`,
  searchExpr: sql`f_unaccent(lower(b.name || ' ' || coalesce(b.inventory_number, '')))`,
  defaultSort: [{ field: 'book_number', direction: 'asc' }],
  fields: {
    year: num('year'), book_number: num('book_number'), entry_date: date('entry_date'), kind: enumf('kind'), name: text('name'),
    asset_id: f({ type: 'enum', pgType: 'text', expr: sql`b.asset_id::text` }),
    acquisition_value: money('acquisition_value'), depreciation: money('depreciation'), accumulated: money('accumulated'),
    written_down: money('written_down'), sale_value: money('sale_value'), gain: money('gain'),
  },
};

/** An asset with its figures after its latest book row (or its opening values when it has none). */
export function assetSource(spId: string): SQL {
  return sql`(
    SELECT a.*, coalesce(last.accumulated, a.opening_depreciation) AS accumulated, coalesce(last.written_down, a.value - a.opening_depreciation) AS written_down
    FROM fixed_asset a
    LEFT JOIN LATERAL (SELECT accumulated, written_down FROM fixed_asset_entry WHERE asset_id = a.id ORDER BY year DESC, book_number DESC LIMIT 1) last ON true
    WHERE a.sp_id = ${spId}
  ) b`;
}

export const ASSET_LIST: ListSpec = {
  idExpr: sql`b.id::uuid`,
  searchExpr: sql`f_unaccent(lower(b.name || ' ' || coalesce(b.inventory_number, '')))`,
  defaultSort: [{ field: 'acquired_on', direction: 'desc' }],
  fields: {
    name: text('name'), inventory_number: text('inventory_number'), acquired_on: date('acquired_on'), status: enumf('status'),
    value: money('value'), accumulated: money('accumulated'), written_down: money('written_down'),
  },
};
