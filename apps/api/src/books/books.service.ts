import { Injectable } from '@nestjs/common';
import {
  AppError, KR_COLUMN_FIELDS, type FixedAssetInput, type FixedAssetRow, type FixedAssetUpdate, type KpoOpeningInput, type KpoOpeningItem, type KpoRow, type KpoSummary, type KrRow, type KrSummary,
  type KssEntryRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import { addMoney, capitalGain, parseMoneyInput, subMoney, yearlyDepreciation } from '@sp/domain';
import { queryList, sql, type Tx } from '@sp/db';
import { recordAudit } from '../platform/audit';
import type { ScopedContext } from '../platform/operations';
import { rsConfigStore } from '../taxes/config/rs-config';
import { ASSET_LIST, KPO_LIST, KR_LIST, KSS_LIST, assetSource, kpoSource, krSource, kssSource } from './books.sql';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const m2 = (v: unknown): string => Number(v ?? 0).toFixed(2);
const m2n = (v: unknown): string | null => (v === null || v === undefined ? null : Number(v).toFixed(2));
const KR_FIELDS = [...Object.values(KR_COLUMN_FIELDS), 'vat', 'recognized', 'unrecognized'] as const;

const toKr = (r: Raw): KrRow => ({
  id: String(r['id']), kind: r['kind'] as KrRow['kind'], year: Number(r['year']), book_number: Number(r['book_number']), date: String(r['date']),
  description: String(r['description']), column: r['column'] as KrRow['column'],
  ...(Object.fromEntries(KR_FIELDS.map((k) => [k, m2(r[k])])) as Record<(typeof KR_FIELDS)[number], string>),
  expense_id: str(r['expense_id']), asset_id: str(r['asset_id']), storno: Boolean(r['storno']),
});
const toOpening = (r: Raw): KpoOpeningItem => ({
  id: String(r['id']), part: r['part'] as KpoOpeningItem['part'], party: String(r['party']), document_number: String(r['document_number']),
  document_date: String(r['document_date']), amount: m2(r['amount']), settled_on: str(r['settled_on']), version: Number(r['version']),
});
const toKpo = (r: Raw): KpoRow => ({
  id: String(r['id']), part: r['part'] as KpoRow['part'], kind: r['kind'] as KpoRow['kind'], date: String(r['date']),
  document_number: String(r['document_number']), document_date: String(r['document_date']), party: String(r['party']),
  amount: m2(r['amount']), paid: m2(r['paid']), open_after: m2(r['open_after']), open_total: m2(r['open_total']),
  net: r['net'] === null || r['net'] === undefined ? null : m2(r['net']), vat: r['vat'] === null || r['vat'] === undefined ? null : m2(r['vat']),
  statement_number: str(r['statement_number']), opening_item_id: str(r['opening_item_id']),
  book_number: r['book_number'] === null || r['book_number'] === undefined ? null : Number(r['book_number']),
  invoice_id: str(r['invoice_id']), supplier_invoice_id: str(r['supplier_invoice_id']),
});
const toKss = (r: Raw): KssEntryRow => ({
  id: String(r['id']), asset_id: String(r['asset_id']), kind: r['kind'] as KssEntryRow['kind'], year: Number(r['year']), book_number: Number(r['book_number']),
  entry_date: String(r['entry_date']), name: String(r['name']), inventory_number: str(r['inventory_number']), document: str(r['document']),
  acquisition_value: m2(r['acquisition_value']), useful_life_years: Number(r['useful_life_years']), rate: str(r['rate']), depreciation: m2(r['depreciation']), accumulated: m2(r['accumulated']),
  written_down: m2(r['written_down']), sale_value: m2n(r['sale_value']), gain: m2n(r['gain']),
  kr_number: r['kr_number'] === null || r['kr_number'] === undefined ? null : Number(r['kr_number']),
});
const toAsset = (r: Raw): FixedAssetRow => ({
  id: String(r['id']), name: String(r['name']), inventory_number: str(r['inventory_number']), acquired_on: String(r['acquired_on']),
  document_number: str(r['document_number']), document_date: str(r['document_date']), value: m2(r['value']), opening_depreciation: m2(r['opening_depreciation']),
  useful_life_years: Number(r['useful_life_years']), rate: Number(r['rate']).toFixed(2), accumulated: m2(r['accumulated']), written_down: m2(r['written_down']),
  status: r['status'] as FixedAssetRow['status'], disposed_on: str(r['disposed_on']), sale_value: m2n(r['sale_value']), note: str(r['note']), version: Number(r['version']),
});
const ASSET_COLS = sql`b.id, b.name, b.inventory_number, b.acquired_on::text AS acquired_on, b.document_number, b.document_date::text AS document_date, b.value, b.opening_depreciation,
  b.useful_life_years, b.rate, b.accumulated, b.written_down, b.status, b.disposed_on::text AS disposed_on, b.sale_value, b.note, b.version`;
const KSS_COLS = sql`b.id, b.asset_id, b.kind, b.year, b.book_number, b.entry_date::text AS entry_date, b.name, b.inventory_number, b.useful_life_years, b.document,
  b.acquisition_value, b.rate, b.depreciation, b.accumulated, b.written_down, b.sale_value, b.gain, b.kr_number`;
const KPO_COLS = sql`b.id, b.part, b.kind, b.date::text AS date, b.document_number, b.document_date::text AS document_date, b.party, b.amount, b.paid,
  b.net, b.vat, b.statement_number, b.open_after, b.open_total, b.book_number, b.invoice_id, b.supplier_invoice_id, b.opening_item_id`;
const KR_COLS = sql`b.id, b.kind, b.year, b.book_number, b.date::text AS date, b.description, b."column", b.expense_id, b.asset_id, b.storno, ${sql.raw(KR_FIELDS.map((k) => `b.${k}`).join(', '))}`;

const today = () => new Date().toISOString().slice(0, 10);
const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : null);
/** Value, opening depreciation and rate of the asset dialog, checked (26.8). */
function assetAmounts(input: Pick<FixedAssetInput, 'value' | 'opening_depreciation' | 'rate' | 'useful_life_years'>): { value: string; opening: string; rate: string } {
  const value = parseMoneyInput(input.value) ?? '0.00';
  const opening = input.opening_depreciation ? (parseMoneyInput(input.opening_depreciation) ?? '0.00') : '0.00';
  if (Number(value) <= 0) throw new AppError('VALIDATION_FAILED', undefined, { value: 'settings.err_money' });
  if (Number(opening) > Number(value)) throw new AppError('VALIDATION_FAILED', undefined, { opening_depreciation: 'kss.err_opening' });
  const rate = input.rate && input.rate.trim() ? Number(input.rate.replace(',', '.')).toFixed(2) : (100 / input.useful_life_years).toFixed(2);
  return { value, opening, rate };
}
const nextNumber = async (tx: Tx, firmId: string, spId: string, book: 'KR' | 'KSS', year: number): Promise<number> =>
  Number(((await tx.execute(sql`SELECT next_book_number(${firmId}::uuid, ${spId}::uuid, ${book}, ${year}) AS n`)).rows[0] as { n: number }).n);

/** Knjiga rashoda, Knjiga potraživanja i obaveza, Knjiga stalnih sredstava (business 26.6-26.8). */
@Injectable()
export class BooksService {
  /* ---------- KR ---------- */
  krList(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<KrRow>> {
    const defaults = rsConfigStore.asOf(today()).get<Record<string, string>>('books.kr.system_defaults');
    return queryList(ctx.tx, KR_LIST, input, { select: KR_COLS, from: sql`FROM ${krSource(spId, defaults)}`, mapRow: toKr });
  }

  async krSummary(ctx: ScopedContext, spId: string, year: number): Promise<KrSummary> {
    const defaults = rsConfigStore.asOf(today()).get<Record<string, string>>('books.kr.system_defaults');
    const sums = sql.raw(KR_FIELDS.map((k) => `coalesce(sum(b.${k}), 0)::numeric(14,2)::text AS ${k}`).join(', '));
    const r = await ctx.tx.execute(sql`SELECT extract(month FROM b.date)::int AS month, ${sums} FROM ${krSource(spId, defaults)} WHERE b.year = ${year} GROUP BY 1 ORDER BY 1`);
    return { year, months: (r.rows as Raw[]).map((x) => ({ month: Number(x['month']), ...(Object.fromEntries(KR_FIELDS.map((k) => [k, String(x[k])])) as Record<(typeof KR_FIELDS)[number], string>) })) };
  }

  /* ---------- KPO ---------- */
  kpoList(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<KpoRow>> {
    return queryList(ctx.tx, KPO_LIST, input, { select: KPO_COLS, from: sql`FROM ${kpoSource(spId)}`, mapRow: toKpo });
  }

  async kpoSummary(ctx: ScopedContext, spId: string, year: number): Promise<KpoSummary> {
    const r = await ctx.tx.execute(sql`
      SELECT b.part,
        coalesce(sum(b.amount - b.paid) FILTER (WHERE b.year < ${year}), 0)::numeric(14,2)::text AS brought,
        coalesce(sum(b.amount) FILTER (WHERE b.year = ${year}), 0)::numeric(14,2)::text AS documents,
        coalesce(sum(b.paid) FILTER (WHERE b.year = ${year}), 0)::numeric(14,2)::text AS payments,
        coalesce(sum(b.amount - b.paid) FILTER (WHERE b.year <= ${year}), 0)::numeric(14,2)::text AS carried
      FROM ${kpoSource(spId)} GROUP BY b.part`);
    const of = (part: string) => {
      const x = (r.rows as Raw[]).find((p) => p['part'] === part);
      return { brought: String(x?.['brought'] ?? '0.00'), documents: String(x?.['documents'] ?? '0.00'), payments: String(x?.['payments'] ?? '0.00'), carried: String(x?.['carried'] ?? '0.00') };
    };
    return { year, receivables: of('RECEIVABLE'), payables: of('PAYABLE') };
  }

  /* ---------- KPO opening state (26.7) ---------- */
  async openingItems(ctx: ScopedContext, spId: string): Promise<{ items: KpoOpeningItem[] }> {
    const r = await ctx.tx.execute(sql`SELECT id, part, party, document_number, document_date::text AS document_date, amount::text AS amount,
      settled_on::text AS settled_on, version FROM kpo_opening_item WHERE sp_id = ${spId} ORDER BY part, document_date, document_number`);
    return { items: (r.rows as Raw[]).map(toOpening) };
  }

  private openingValues(input: KpoOpeningInput) {
    const amount = parseMoneyInput(input.amount);
    if (!amount || Number(amount) <= 0) throw new AppError('VALIDATION_FAILED', undefined, { amount: 'settings.err_money' });
    const settledOn = input.settled_on ? input.settled_on : null;
    if (settledOn && settledOn < input.document_date) throw new AppError('VALIDATION_FAILED', undefined, { settled_on: 'kpo.err_settled' });
    return { part: input.part, party: input.party, documentNumber: input.document_number, documentDate: input.document_date, amount, settledOn };
  }

  async createOpening(ctx: ScopedContext, spId: string, input: KpoOpeningInput): Promise<KpoOpeningItem> {
    const v = this.openingValues(input);
    const r = await ctx.tx.execute(sql`INSERT INTO kpo_opening_item (id, firm_id, sp_id, part, party, document_number, document_date, amount, settled_on, created_by, updated_by)
      VALUES (gen_random_uuid(), ${ctx.firmId}, ${spId}, ${v.part}, ${v.party}, ${v.documentNumber}, ${v.documentDate}, ${v.amount}, ${v.settledOn}, ${ctx.user.id}, ${ctx.user.id})
      RETURNING id, part, party, document_number, document_date::text AS document_date, amount::text AS amount, settled_on::text AS settled_on, version`);
    const item = toOpening(r.rows[0] as Raw);
    await recordAudit(ctx.tx, ctx, { action: 'kpo_opening.created', entity: 'sp', entityId: spId, spId, after: item });
    return item;
  }

  async updateOpening(ctx: ScopedContext, spId: string, id: string, input: KpoOpeningInput & { expected_version: number }): Promise<KpoOpeningItem> {
    const v = this.openingValues(input);
    const r = await ctx.tx.execute(sql`UPDATE kpo_opening_item SET part = ${v.part}, party = ${v.party}, document_number = ${v.documentNumber},
      document_date = ${v.documentDate}, amount = ${v.amount}, settled_on = ${v.settledOn}, version = version + 1, updated_at = now(), updated_by = ${ctx.user.id}
      WHERE id = ${id} AND sp_id = ${spId} AND version = ${input.expected_version}
      RETURNING id, part, party, document_number, document_date::text AS document_date, amount::text AS amount, settled_on::text AS settled_on, version`);
    if (r.rows.length === 0) {
      const exists = await ctx.tx.execute(sql`SELECT 1 FROM kpo_opening_item WHERE id = ${id} AND sp_id = ${spId}`);
      throw new AppError(exists.rows.length > 0 ? 'VERSION_CONFLICT' : 'NOT_FOUND');
    }
    const item = toOpening(r.rows[0] as Raw);
    await recordAudit(ctx.tx, ctx, { action: 'kpo_opening.updated', entity: 'sp', entityId: spId, spId, after: item });
    return item;
  }

  async deleteOpening(ctx: ScopedContext, spId: string, id: string): Promise<{ ok: true }> {
    const r = await ctx.tx.execute(sql`DELETE FROM kpo_opening_item WHERE id = ${id} AND sp_id = ${spId} RETURNING id, party, document_number`);
    if (r.rows.length === 0) throw new AppError('NOT_FOUND');
    await recordAudit(ctx.tx, ctx, { action: 'kpo_opening.deleted', entity: 'sp', entityId: spId, spId, before: r.rows[0] });
    return { ok: true };
  }

  /* ---------- KSS ---------- */
  kssEntries(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<KssEntryRow>> {
    return queryList(ctx.tx, KSS_LIST, input, { select: KSS_COLS, from: sql`FROM ${kssSource(spId)}`, mapRow: toKss });
  }

  kssAssets(ctx: ScopedContext, spId: string, input: ListInput): Promise<ListOutput<FixedAssetRow>> {
    return queryList(ctx.tx, ASSET_LIST, input, { select: ASSET_COLS, from: sql`FROM ${assetSource(spId)}`, mapRow: toAsset });
  }

  async asset(ctx: ScopedContext, spId: string, id: string): Promise<FixedAssetRow> {
    const r = await ctx.tx.execute(sql`SELECT ${ASSET_COLS} FROM ${assetSource(spId)} WHERE b.id = ${id}`);
    const raw = r.rows[0] as Raw | undefined;
    if (!raw) throw new AppError('NOT_FOUND');
    return toAsset(raw);
  }

  async createAsset(ctx: ScopedContext, spId: string, input: FixedAssetInput): Promise<FixedAssetRow> {
    const { value, opening, rate } = assetAmounts(input);
    const year = Number(input.acquired_on.slice(0, 4));
    if (input.expense_id) {
      // One asset per purchase; a cancelled expense cannot become an asset.
      const e = (await ctx.tx.execute(sql`
        SELECT e.status, EXISTS (SELECT 1 FROM fixed_asset a WHERE a.expense_id = e.id) AS taken FROM expense e WHERE e.id = ${input.expense_id} AND e.sp_id = ${spId}`)).rows[0] as Raw | undefined;
      if (!e) throw new AppError('NOT_FOUND');
      if (e['status'] !== 'ACTIVE' || e['taken']) throw new AppError('INVALID_STATE');
    }
    if (input.supplier_invoice_id) {
      const s = (await ctx.tx.execute(sql`SELECT 1 FROM supplier_invoice WHERE id = ${input.supplier_invoice_id} AND sp_id = ${spId}`)).rows[0];
      if (!s) throw new AppError('NOT_FOUND');
    }
    const r = await ctx.tx.execute(sql`
      INSERT INTO fixed_asset (id, firm_id, sp_id, name, inventory_number, acquired_on, document_number, document_date, value, opening_depreciation,
        useful_life_years, rate, note, expense_id, supplier_invoice_id, created_by, updated_by)
      VALUES (gen_random_uuid(), ${ctx.firmId}, ${spId}, ${input.name.trim()}, ${blank(input.inventory_number)}, ${input.acquired_on}, ${blank(input.document_number)},
        ${blank(input.document_date)}, ${value}, ${opening}, ${input.useful_life_years}, ${rate}, ${blank(input.note)},
        ${input.expense_id ?? null}, ${input.supplier_invoice_id ?? null}, ${ctx.actor.id}, ${ctx.actor.id})
      RETURNING id`);
    const id = String((r.rows[0] as Raw)['id']);
    // The asset's first row: brought in with its opening depreciation, or acquired (26.8).
    await ctx.tx.execute(sql`
      INSERT INTO fixed_asset_entry (id, firm_id, sp_id, asset_id, kind, year, book_number, entry_date, acquisition_value, rate, accumulated, written_down, created_by, updated_by)
      VALUES (gen_random_uuid(), ${ctx.firmId}, ${spId}, ${id}, ${Number(opening) > 0 ? 'OPENING' : 'ACQUISITION'}, ${year},
        ${await nextNumber(ctx.tx, ctx.firmId, spId, 'KSS', year)}, ${input.acquired_on}, ${value}, ${rate}, ${opening}, ${subMoney(value, opening)}, ${ctx.actor.id}, ${ctx.actor.id})`);
    const after = await this.asset(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.created', entity: 'fixed_asset', entityId: id, spId, after });
    return after;
  }

  /**
   * Edits an asset (26.8). Name, inventory number, document and note always; amounts and dates only while it is active: its
   * first book row takes the new values and the depreciation of every year already calculated is calculated again, as a rerun
   * of "Obračunaj amortizaciju" would (new KSS and KR numbers for those rows).
   */
  async updateAsset(ctx: ScopedContext, spId: string, id: string, input: FixedAssetUpdate): Promise<FixedAssetRow> {
    const before = await this.asset(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    const { value, opening, rate } = assetAmounts(input);
    const changed = value !== before.value || opening !== before.opening_depreciation || rate !== before.rate
      || input.useful_life_years !== before.useful_life_years || input.acquired_on !== before.acquired_on;
    if (changed && before.status !== 'ACTIVE') throw new AppError('INVALID_STATE');
    await ctx.tx.execute(sql`
      UPDATE fixed_asset SET name = ${input.name.trim()}, inventory_number = ${blank(input.inventory_number)}, acquired_on = ${input.acquired_on},
        document_number = ${blank(input.document_number)}, document_date = ${blank(input.document_date)}, value = ${value}, opening_depreciation = ${opening},
        useful_life_years = ${input.useful_life_years}, rate = ${rate}, note = ${blank(input.note)},
        version = version + 1, updated_at = now(), updated_by = ${ctx.actor.id}
      WHERE id = ${id} AND sp_id = ${spId}`);
    if (changed) {
      const first = (await ctx.tx.execute(sql`SELECT id, year FROM fixed_asset_entry WHERE asset_id = ${id} AND kind IN ('OPENING','ACQUISITION') LIMIT 1`)).rows[0] as Raw | undefined;
      const year = Number(input.acquired_on.slice(0, 4));
      if (first) {
        // A row that moves to another year takes that year's next number; its old number is not reused.
        const number = Number(first['year']) === year ? null : await nextNumber(ctx.tx, ctx.firmId, spId, 'KSS', year);
        await ctx.tx.execute(sql`
          UPDATE fixed_asset_entry SET kind = ${Number(opening) > 0 ? 'OPENING' : 'ACQUISITION'}, year = ${year}, book_number = coalesce(${number}::int, book_number),
            entry_date = ${input.acquired_on}, acquisition_value = ${value}, rate = ${rate}, accumulated = ${opening}, written_down = ${subMoney(value, opening)},
            updated_at = now(), updated_by = ${ctx.actor.id}
          WHERE id = ${String(first['id'])}`);
      }
      const years = (await ctx.tx.execute(sql`SELECT DISTINCT year FROM fixed_asset_entry WHERE asset_id = ${id} AND kind = 'DEPRECIATION' ORDER BY year`)).rows as Raw[];
      for (const y of years) await this.depreciateAsset(ctx, spId, id, Number(y['year']));
    }
    const after = await this.asset(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.updated', entity: 'fixed_asset', entityId: id, spId, before, after });
    return after;
  }

  async disposeAsset(ctx: ScopedContext, spId: string, id: string, input: { disposed_on: string; sale_value: string; expected_version: number }): Promise<FixedAssetRow> {
    const before = await this.asset(ctx, spId, id);
    if (before.status !== 'ACTIVE') throw new AppError('INVALID_STATE');
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (input.disposed_on < before.acquired_on) throw new AppError('VALIDATION_FAILED', undefined, { disposed_on: 'kss.err_disposed' });
    const sale = parseMoneyInput(input.sale_value) ?? '0.00';
    const year = Number(input.disposed_on.slice(0, 4));
    await ctx.tx.execute(sql`UPDATE fixed_asset SET status = 'DISPOSED', disposed_on = ${input.disposed_on}, sale_value = ${sale}, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.id} WHERE id = ${id}`);
    // Depreciation up to the disposal month first, so the gain is on the written-down value of that day.
    await this.depreciateAsset(ctx, spId, id, year);
    const now = await this.asset(ctx, spId, id);
    await ctx.tx.execute(sql`
      INSERT INTO fixed_asset_entry (id, firm_id, sp_id, asset_id, kind, year, book_number, entry_date, accumulated, written_down, sale_value, gain, created_by, updated_by)
      VALUES (gen_random_uuid(), ${ctx.firmId}, ${spId}, ${id}, 'DISPOSAL', ${year}, ${await nextNumber(ctx.tx, ctx.firmId, spId, 'KSS', year)}, ${input.disposed_on},
        ${now.accumulated}, '0.00', ${sale}, ${capitalGain(sale, now.written_down)}, ${ctx.actor.id}, ${ctx.actor.id})`);
    const after = await this.asset(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.disposed', entity: 'fixed_asset', entityId: id, spId, before, after });
    return after;
  }

  /**
   * Undoes a disposal (26.8), the way to correct its date or sale value: the asset is active again, its DISPOSAL row is deleted
   * (its number is not reused) and the depreciation of the disposal year and later is recalculated for every year already run
   * for this SP; a year nobody has run keeps no row for it.
   */
  async undisposeAsset(ctx: ScopedContext, spId: string, id: string, expectedVersion: number): Promise<FixedAssetRow> {
    const before = await this.asset(ctx, spId, id);
    if (before.status !== 'DISPOSED' || !before.disposed_on) throw new AppError('INVALID_STATE');
    if (before.version !== expectedVersion) throw new AppError('VERSION_CONFLICT', { current: before });
    const from = Number(before.disposed_on.slice(0, 4));
    await ctx.tx.execute(sql`DELETE FROM fixed_asset_entry WHERE asset_id = ${id} AND kind = 'DISPOSAL'`);
    await ctx.tx.execute(sql`UPDATE fixed_asset SET status = 'ACTIVE', disposed_on = NULL, sale_value = NULL, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.id} WHERE id = ${id} AND sp_id = ${spId}`);
    const run = (await ctx.tx.execute(sql`
      SELECT DISTINCT year FROM fixed_asset_entry WHERE sp_id = ${spId} AND kind = 'DEPRECIATION' AND year >= ${from} AND asset_id <> ${id} ORDER BY year`)).rows as Raw[];
    const ran = new Set(run.map((y) => Number(y['year'])));
    const own = (await ctx.tx.execute(sql`SELECT DISTINCT year FROM fixed_asset_entry WHERE asset_id = ${id} AND kind = 'DEPRECIATION' AND year >= ${from}`)).rows as Raw[];
    for (const y of own) if (!ran.has(Number(y['year']))) await ctx.tx.execute(sql`DELETE FROM fixed_asset_entry WHERE asset_id = ${id} AND kind = 'DEPRECIATION' AND year = ${Number(y['year'])}`);
    for (const year of [...ran].sort()) await this.depreciateAsset(ctx, spId, id, year);
    const after = await this.asset(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.undisposed', entity: 'fixed_asset', entityId: id, spId, before, after });
    return after;
  }

  async deleteAsset(ctx: ScopedContext, spId: string, id: string): Promise<{ ok: true }> {
    const before = await this.asset(ctx, spId, id);
    const used = await ctx.tx.execute(sql`SELECT 1 FROM fixed_asset_entry WHERE asset_id = ${id} AND kind IN ('DEPRECIATION','DISPOSAL') LIMIT 1`);
    if (used.rows.length > 0) throw new AppError('INVALID_STATE');
    await ctx.tx.execute(sql`DELETE FROM fixed_asset WHERE id = ${id} AND sp_id = ${spId}`);
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.deleted', entity: 'fixed_asset', entityId: id, spId, before });
    return { ok: true };
  }

  /** "Obračunaj amortizaciju za {year}": replaces the year's depreciation rows of every asset (26.8). */
  async depreciate(ctx: ScopedContext, spId: string, year: number): Promise<{ year: number; rows: number; total: string }> {
    const assets = await ctx.tx.execute(sql`SELECT id FROM fixed_asset WHERE sp_id = ${spId} AND acquired_on <= ${`${year}-12-31`} AND (disposed_on IS NULL OR disposed_on >= ${`${year}-01-01`}) ORDER BY acquired_on, id`);
    let rows = 0;
    let total = '0.00';
    for (const a of assets.rows as Raw[]) {
      const amount = await this.depreciateAsset(ctx, spId, String(a['id']), year);
      if (amount !== null) { rows += 1; total = addMoney(total, amount); }
    }
    await recordAudit(ctx.tx, ctx, { action: 'fixed_asset.depreciated', entity: 'sp', entityId: spId, spId, after: { year, rows, total } });
    return { year, rows, total };
  }

  /** One asset's depreciation row for `year`, replacing an earlier one; null when nothing is written off. */
  private async depreciateAsset(ctx: ScopedContext, spId: string, id: string, year: number): Promise<string | null> {
    await ctx.tx.execute(sql`DELETE FROM fixed_asset_entry WHERE asset_id = ${id} AND kind = 'DEPRECIATION' AND year = ${year}`);
    const a = (await ctx.tx.execute(sql`
      SELECT value::text AS value, rate::text AS rate, acquired_on::text AS acquired_on, disposed_on::text AS disposed_on,
        (opening_depreciation + coalesce((SELECT sum(depreciation) FROM fixed_asset_entry WHERE asset_id = a.id AND kind = 'DEPRECIATION' AND year < ${year}), 0))::numeric(14,2)::text AS before
      FROM fixed_asset a WHERE id = ${id}`)).rows[0] as Raw;
    const amount = yearlyDepreciation({
      acquisitionValue: String(a['value']), accumulated: String(a['before']), ratePercent: String(a['rate']),
      acquiredOn: String(a['acquired_on']), disposedOn: str(a['disposed_on']), year,
    });
    if (Number(amount) <= 0) return null;
    const accumulated = addMoney(String(a['before']), amount);
    const disposed = str(a['disposed_on']);
    const date = disposed && disposed.startsWith(String(year)) ? disposed : `${year}-12-31`;
    await ctx.tx.execute(sql`
      INSERT INTO fixed_asset_entry (id, firm_id, sp_id, asset_id, kind, year, book_number, entry_date, rate, depreciation, accumulated, written_down, kr_number, created_by, updated_by)
      VALUES (gen_random_uuid(), ${ctx.firmId}, ${spId}, ${id}, 'DEPRECIATION', ${year}, ${await nextNumber(ctx.tx, ctx.firmId, spId, 'KSS', year)}, ${date},
        ${String(a['rate'])}, ${amount}, ${accumulated}, ${subMoney(String(a['value']), accumulated)}, ${await nextNumber(ctx.tx, ctx.firmId, spId, 'KR', year)},
        ${ctx.actor.id}, ${ctx.actor.id})`);
    return amount;
  }
}
