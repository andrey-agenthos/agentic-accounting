import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { MemoryStorage } from '../statements/adapters/storage';
import { FakeOcrProvider } from './adapters/fake-ocr';
import { FakeDocumentParser } from '../statements/adapters/fake-parser';
import { StatementProcessor } from '../statements/processing/statement-processor';
import { DocumentProcessor } from './documents.processor';

let h: Harness;
let firmA: string, firmB: string, firmC: string;
let spA1: string, spA2: string, spC1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>, broke: ReturnType<Harness['client']>;
let processor: DocumentProcessor, ocr: FakeOcrProvider;
let acme: string;

/** A PDF whose OCR result is steered by the marker (see FakeOcrProvider). */
const pdf = (marker: unknown, opts: { pages?: number; salt?: string } = {}) =>
  Buffer.from(`%PDF-1.4\n%${opts.salt ?? Math.random()}\n${'<< /Type /Page >>\n'.repeat(opts.pages ?? 1)}%FAKE-OCR${JSON.stringify(marker)}`);
const failing = (reason: string, salt = String(Math.random())) => Buffer.from(`%PDF-1.4\n%${salt}\n<< /Type /Page >>\n%FAKE-OCR-FAIL:${reason}`);
const bill = (over: Record<string, unknown> = {}) => ({
  fields: { number: '1450/26', issued_at: '2026-11-03', due_at: '2026-12-03', counterparty_name: 'Primjer Net d.o.o.', counterparty_tax_id: '4400000000099', currency: 'BAM', total: '230.00', suggested_category: 'Usluge' },
  confidence: { number: 0.97, total: 0.98, due_at: 0.6 }, lines: [{ description: 'Održavanje', quantity: '1', unit_price: '230.00', amount: '230.00' }], ...over,
});

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(DocumentProcessor, { strict: false });
  ocr = h.app.get(FakeOcrProvider, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  firmB = await h.fixtures.firm('Biro B');
  firmC = await h.fixtures.firm('Biro C');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  spA2 = await h.fixtures.sp(firmA, 'SP A2');
  spC1 = await h.fixtures.sp(firmC, 'SP C1');
  // Firm C has only a DRAFT SP: no monthly grant, so the balance is 0 (AC-9.3).
  await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`UPDATE sp SET status = 'DRAFT' WHERE id = ${spC1}`));
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  await h.fixtures.member(firmB, 'other@b.test', 'OWNER');
  await h.fixtures.member(firmC, 'broke@c.test', 'OWNER');
  await h.fixtures.spUser(firmA, spA1, 'sp@a.test');
  [owner, accountant, spUser, other, broke] = [h.client(), h.client(), h.client(), h.client(), h.client()];
  await Promise.all([owner.signIn('owner@a.test'), accountant.signIn('acc@a.test'), spUser.signIn('sp@a.test'), other.signIn('other@b.test'), broke.signIn('broke@c.test')]);
  const c = await owner.call('POST', `/sp/${spA1}/customers`, { name: 'ACME d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka' });
  acme = c.body.id;
});
afterAll(async () => { await h?.stop(); });

const storage = () => h.app.get(MemoryStorage, { strict: false });
/** The browser path: presigned PUT, then register. Returns the registered rows. */
async function upload(c: typeof owner, spId: string, kind: 'ISSUED_INVOICE' | 'SUPPLIER_BILL', files: { name: string; bytes: Buffer }[]) {
  const urls = await c.call('POST', `/sp/${spId}/documents/upload-urls`, { kind, files: files.map((f) => ({ file_name: f.name, size_bytes: f.bytes.byteLength })) });
  expect(urls.status).toBe(200);
  for (const [i, f] of files.entries()) {
    const put = await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[i].url, headers: { 'content-type': 'application/octet-stream' }, payload: f.bytes });
    expect(put.statusCode).toBe(204);
  }
  return c.call('POST', `/sp/${spId}/documents`, { document_ids: urls.body.uploads.map((u: { document_id: string }) => u.document_id) });
}
const credits = async () => (await owner.call('GET', '/firm/credits')).body;
const detail = async (c: typeof owner, spId: string, id: string) => (await c.call('GET', `/sp/${spId}/documents/${id}`)).body;

describe('upload and the confirmation dialog', () => {
  it('registers by magic bytes, counts pages, and spends nothing until the user scans (AC-9.1)', async () => {
    const before = (await credits()).balance;
    const calls = ocr.calls.length;
    const res = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'racun.pdf', bytes: pdf(bill(), { pages: 2 }) }]);
    expect(res.status).toBe(201 === res.status ? 201 : 200);
    expect(res.body.items[0]).toMatchObject({ status: 'UPLOADED', page_count: 2, mime: 'application/pdf', credits_charged: 0, kind: 'SUPPLIER_BILL' });
    const id = res.body.items[0].id;
    const quote = await owner.call('POST', `/sp/${spA1}/documents/quote`, { document_ids: [id] });
    expect(quote.body).toMatchObject({ total_cost: 2, balance: before, remaining: before - 2, sufficient: true, affordable_count: 1 });
    expect(quote.body.items[0]).toMatchObject({ pages: 2, cost: 2 });
    // Neither registering nor quoting called the provider or touched the ledger.
    expect(ocr.calls.length).toBe(calls);
    expect((await credits()).balance).toBe(before);
  });

  it('rejects a file that is not a document, whatever its extension', async () => {
    const res = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'fake.pdf', bytes: Buffer.from('MZ not a document at all') }]);
    expect(res.body.items[0]).toMatchObject({ status: 'FAILED', failure_reason: 'UNSUPPORTED_FORMAT' });
  });

  it('accepts images and counts one page', async () => {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`jfif${Math.random()}%FAKE-OCR${JSON.stringify(bill())}`)]);
    const res = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'foto.jpg', bytes: jpg }]);
    expect(res.body.items[0]).toMatchObject({ status: 'UPLOADED', page_count: 1, mime: 'image/jpeg' });
  });

  it('warns about identical content before charging and links the original (AC-9.5)', async () => {
    const bytes = pdf(bill({}), { salt: 'same-content' });
    const first = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'a.pdf', bytes }]);
    const second = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'b.pdf', bytes }]);
    expect(second.body.items[0]).toMatchObject({ status: 'DUPLICATE', duplicate_of: first.body.items[0].id });
    const scan = await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [second.body.items[0].id] });
    expect(scan.status).toBe(409);
    // The same bytes in another SP are a different document.
    expect((await upload(owner, spA2, 'SUPPLIER_BILL', [{ name: 'a.pdf', bytes }])).body.items[0].status).toBe('UPLOADED');
  });
});

describe('scan, extraction and refund', () => {
  it('reserves credits on confirm, extracts with confidence, and records the cost in the history', async () => {
    const before = (await credits()).balance;
    const up = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'primjer-net.pdf', bytes: pdf(bill()) }]);
    const id = up.body.items[0].id;
    const scan = await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [id] });
    expect(scan.status).toBe(200);
    expect(scan.body).toMatchObject({ charged: 1, balance: before - 1 });
    expect(scan.body.items[0]).toMatchObject({ status: 'SCANNING', credits_charged: 1, source: 'SCANNED' });
    expect(await processor.drain()).toBeGreaterThanOrEqual(1);
    const d = await detail(owner, spA1, id);
    expect(d.status).toBe('EXTRACTED');
    expect(d.extraction.fields).toMatchObject({ number: '1450/26', total: '230.00', counterparty_name: 'Primjer Net d.o.o.' });
    expect(d.extraction.confidence.due_at).toBe(0.6);
    expect(typeof d.extraction.fields.total).toBe('string');
    expect(d.history.map((x: { action: string }) => x.action)).toEqual(['UPLOADED', 'SCANNED']);
    expect(d.file_url).toContain('/api/storage?key=');
    expect((await credits()).balance).toBe(before - 1);
  });

  it('refunds a failed scan: SCAN -2 and REFUND +2 (AC-9.2), also for an empty result and a wrong kind', async () => {
    const before = (await credits()).balance;
    const bytes = failing('FILE_CORRUPTED');
    const up = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'bad.pdf', bytes: Buffer.concat([bytes, Buffer.from('<< /Type /Page >>')]) }]);
    const id = up.body.items[0].id;
    expect(up.body.items[0].page_count).toBe(2);
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [id] });
    expect((await credits()).balance).toBe(before - 2);
    await processor.drain();
    expect(await detail(owner, spA1, id)).toMatchObject({ status: 'FAILED', failure_reason: 'FILE_CORRUPTED', credits_charged: 2 });
    expect((await credits()).balance).toBe(before);
    const ledger = (await owner.call('POST', '/firm/credits/ledger/query', { first: 50 })).body.items.filter((r: { document_id: string }) => r.document_id === id);
    expect(ledger.map((r: { reason: string; delta: number }) => [r.reason, r.delta]).sort()).toEqual([['REFUND', 2], ['SCAN', -2]]);
    expect((await detail(owner, spA1, id)).history.map((x: { action: string }) => x.action)).toContain('REFUNDED');

    const empty = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'prazno.pdf', bytes: pdf({ fields: { number: 'X' } }) }]);
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [empty.body.items[0].id] });
    await processor.drain();
    expect(await detail(owner, spA1, empty.body.items[0].id)).toMatchObject({ status: 'FAILED', failure_reason: 'NO_CONTENT' });

    const wrong = await upload(owner, spA1, 'ISSUED_INVOICE', [{ name: 'pogresno.pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.4\n%FAKE-FAIL:NO_CONTENT\n'), pdf({ ...bill(), detected_kind: 'SUPPLIER_BILL' })]) }]);
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [wrong.body.items[0].id] });
    await processor.drain();
    expect(await detail(owner, spA1, wrong.body.items[0].id)).toMatchObject({ status: 'FAILED', failure_reason: 'WRONG_DOCUMENT_TYPE' });
    expect((await credits()).balance).toBe(before);
  });

  it('moves a bank statement uploaded as an issued invoice to the statements, refunded, and imports it once', async () => {
    const before = (await credits()).balance;
    const parser = h.app.get(FakeDocumentParser, { strict: false });
    const statements = h.app.get(StatementProcessor, { strict: false });
    const parsed = {
      bank_name: 'Nova banka', account_number: '555-000-0077777-11', iban: null, statement_number: '31/2026', period_from: '2026-12-01', period_to: '2026-12-01', currency: 'BAM',
      opening_balance: '100.00', closing_balance: '150.00', total_in: '50.00', total_out: '0.00', warnings: [],
      lines: [{ posted_at: '2026-12-01', amount: '50.00', description: 'Uplata', counterparty_name: 'Neko d.o.o.' }],
    };
    const file = (warnings: unknown[] = []) => Buffer.from(`%PDF-1.4\n<< /Type /Page >>\n%FAKE-OCR-FAIL:WRONG_DOCUMENT_TYPE\n%FAKE-STATEMENTS${JSON.stringify([{ ...parsed, warnings }])}`);
    const scan = async (bytes: Buffer) => {
      const up = await upload(owner, spA1, 'ISSUED_INVOICE', [{ name: 'Izvod 31.pdf', bytes }]);
      const id = up.body.items[0].id as string;
      expect((await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [id] })).status).toBe(200);
      await processor.drain();
      return id;
    };
    const listed = async (id: string) => ((await owner.call('POST', `/sp/${spA1}/documents/query`, { first: 100 })).body.items as { id: string }[]).some((r) => r.id === id);
    const imported = async () => ((await h.t.db.runCrossFirm('test', (tx) => tx.execute(sql`SELECT upload_id FROM statement WHERE sp_id = ${spA1} AND statement_number = '31/2026'`))).rows as { upload_id: string }[]).map((r) => r.upload_id);

    // Something else that only looks readable as a statement stays a failed document; scanning it again is refunded again.
    const letter = await scan(file([{ code: 'WRONG_DOCUMENT_TYPE' }]));
    expect(await detail(owner, spA1, letter)).toMatchObject({ status: 'FAILED', failure_reason: 'WRONG_DOCUMENT_TYPE' });
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [letter] });
    await processor.drain();
    expect((await credits()).balance).toBe(before);

    const id = await scan(file());
    const d = await detail(owner, spA1, id);
    expect(d).toMatchObject({ status: 'DISCARDED', result: { entity: 'statement' } });
    expect(await listed(id)).toBe(false);
    expect((await credits()).balance).toBe(before);
    await statements.tick();
    expect(await imported()).toEqual([d.result.id]);

    // The same file again: already among the statements, so it is neither read nor imported a second time.
    const jobs = parser.created.length;
    const again = await scan(file());
    expect((await detail(owner, spA1, again)).result).toEqual(d.result);
    expect(parser.created.length).toBe(jobs);
    await statements.tick();
    expect(await imported()).toHaveLength(1);
    expect((await credits()).balance).toBe(before);
  });

  it('warns when the lines do not add up and lets the total win', async () => {
    const up = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'zbir.pdf', bytes: pdf(bill({ lines: [{ description: 'A', quantity: '1', unit_price: '100.00', amount: '100.00' }] })) }]);
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [up.body.items[0].id] });
    await processor.drain();
    const d = await detail(owner, spA1, up.body.items[0].id);
    expect(d.extraction.warnings.map((w: { code: string }) => w.code)).toContain('LINES_TOTAL_MISMATCH');
    expect(d.extraction.fields.total).toBe('230.00');
  });

  it('refuses to scan more than the page limit but still allows manual entry', async () => {
    const up = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name: 'dugacak.pdf', bytes: pdf(bill(), { pages: 6 }) }]);
    const id = up.body.items[0].id;
    expect(up.body.items[0]).toMatchObject({ status: 'UPLOADED', page_count: 6 });
    expect((await owner.call('POST', `/sp/${spA1}/documents/quote`, { document_ids: [id] })).status).toBe(409);
    expect((await owner.call('POST', `/sp/${spA1}/documents/manual`, { document_ids: [id] })).body.items[0]).toMatchObject({ status: 'MANUAL', source: 'MANUAL' });
  });
});

describe('credits', () => {
  it('with a zero balance scanning is refused but upload and manual entry work (AC-9.3)', async () => {
    expect((await broke.call('GET', '/firm/credits')).body.balance).toBe(0);
    const up = await upload(broke, spC1, 'SUPPLIER_BILL', [{ name: 'nula.pdf', bytes: pdf(bill()) }]);
    const id = up.body.items[0].id;
    const quote = await broke.call('POST', `/sp/${spC1}/documents/quote`, { document_ids: [id] });
    expect(quote.body).toMatchObject({ sufficient: false, balance: 0, affordable_count: 0 });
    const scan = await broke.call('POST', `/sp/${spC1}/documents/scan`, { document_ids: [id] });
    expect(scan.status).toBe(402);
    expect(scan.body.error).toMatchObject({ code: 'INSUFFICIENT_CREDITS', params: { needed: 1, balance: 0 } });
    const partial = await broke.call('POST', `/sp/${spC1}/documents/scan`, { document_ids: [id], partial: true });
    expect(partial.status).toBe(402);
    expect((await broke.call('POST', `/sp/${spC1}/documents/manual`, { document_ids: [id] })).body.items[0].status).toBe('MANUAL');
  });

  it('scans only the first files that fit when asked to; pack pages are spent after the grant', async () => {
    // There is no pack purchase in the app (business 9.2): the endpoint is gone and pack pages come only from the ledger.
    expect((await broke.call('POST', '/firm/credits/packs', { pack: 'S' })).status).toBe(404);
    expect((await spUser.call('GET', '/firm/credits')).status).toBe(403);
    // Firm C gets 2 pack pages, so a 2 + 1 page batch fits only partly.
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`INSERT INTO credit_ledger (id, firm_id, delta, reason, bucket) VALUES (gen_random_uuid(), ${firmC}, 2, 'ADJUSTMENT', 'PACK')`));
    expect((await broke.call('GET', '/firm/credits')).body).toMatchObject({ balance: 2, pack_left: 2, grant_left: 0 });
    const two = await upload(broke, spC1, 'SUPPLIER_BILL', [{ name: 'dva.pdf', bytes: pdf(bill(), { pages: 2 }) }, { name: 'jedan.pdf', bytes: pdf(bill(), { pages: 1 }) }]);
    const ids = two.body.items.map((r: { id: string }) => r.id);
    const q = await broke.call('POST', `/sp/${spC1}/documents/quote`, { document_ids: ids });
    expect(q.body).toMatchObject({ total_cost: 3, balance: 2, sufficient: false, affordable_count: 1 });
    expect((await broke.call('POST', `/sp/${spC1}/documents/scan`, { document_ids: ids })).status).toBe(402);
    const partial = await broke.call('POST', `/sp/${spC1}/documents/scan`, { document_ids: ids, partial: true });
    expect(partial.body).toMatchObject({ charged: 2, balance: 0 });
    expect(partial.body.items).toHaveLength(1);
    await processor.drain();
    const summary = (await broke.call('GET', '/firm/credits')).body;
    expect(summary).toMatchObject({ balance: 0, used_this_month: 2 });
    expect(summary.used_by_sp).toEqual([{ sp: 'SP C1', credits: 2 }]);
    // Subscription → usage shows the same pages, read from the ledger (it said 0 before).
    expect((await broke.call('GET', '/firm/billing')).body.usage.ocr_credits).toMatchObject({ used: 2, extra: 0 });
  });

  it('notifies the owner once when the balance runs low (business 9.5, slice 18)', async () => {
    const owners = (await owner.call('POST', '/firm/notifications/query', { first: 50 })).body.items as { type: string }[];
    expect(owners.filter((n) => n.type === 'ocr_credits_low')).toHaveLength(0);
    // Leave firm A with 9 credits, then scan one page.
    const { balance } = await credits();
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`INSERT INTO credit_ledger (id, firm_id, delta, reason, bucket, period) VALUES (gen_random_uuid(), ${firmA}, ${-(balance - 10)}, 'ADJUSTMENT', 'GRANT', to_char(now() AT TIME ZONE 'Europe/Sarajevo', 'YYYY-MM'))`));
    const up = await upload(owner, spA2, 'SUPPLIER_BILL', [{ name: 'nisko.pdf', bytes: pdf(bill()) }]);
    await owner.call('POST', `/sp/${spA2}/documents/scan`, { document_ids: [up.body.items[0].id] });
    await processor.drain();
    const list = (await owner.call('POST', '/firm/notifications/query', { first: 50 })).body.items as { type: string; params: { balance: number } }[];
    const low = list.filter((n) => n.type === 'ocr_credits_low');
    expect(low).toHaveLength(1);
    expect(low[0]!.params.balance).toBe(9);
    expect(h.mail.last('owner@a.test')?.subject).toContain('stranica');
    // The accountant is not a recipient of firm-level credit alerts; the SP user does not see them at all.
    expect(((await accountant.call('POST', '/firm/notifications/query', { first: 50 })).body.items as { type: string }[]).some((n) => n.type === 'ocr_credits_low')).toBe(false);
    expect(((await spUser.call('POST', '/firm/notifications/query', { first: 50 })).body.items as { type: string }[]).some((n) => n.type === 'ocr_credits_low')).toBe(false);
  });
});

describe('review and confirm', () => {
  it('creates an issued invoice from an uploaded one: source UPLOADED, status ISSUED, the total wins', async () => {
    const fields = { ...bill().fields, number: '2026-0099', counterparty_name: 'ACME d.o.o.', counterparty_tax_id: '4400000000001', total: '120.00' };
    const up = await upload(owner, spA1, 'ISSUED_INVOICE', [{ name: 'stara-faktura.pdf', bytes: pdf({ ...bill(), fields, lines: [{ description: 'Usluga', quantity: '2', unit_price: '60.00', amount: '120.00' }] }) }]);
    const id = up.body.items[0].id;
    await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [id] });
    await processor.drain();
    const d = await detail(owner, spA1, id);
    expect(d.suggested_customer_id).toBe(acme);
    const body = { expected_version: d.version, number: '2026-0099', issued_at: '2026-11-03', due_at: '2026-12-03', currency: 'BAM', total: '120.00', counterparty_name: 'ACME d.o.o.' };
    expect((await owner.call('POST', `/sp/${spA1}/documents/${id}/confirm`, body)).status).toBe(400);
    const done = await owner.call('POST', `/sp/${spA1}/documents/${id}/confirm`, { ...body, customer_id: acme });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'CONFIRMED', result: { entity: 'invoice' } });
    const inv = (await owner.call('GET', `/sp/${spA1}/invoices/${done.body.result.id}`)).body;
    expect(inv).toMatchObject({ number: '2026-0099', status: 'ISSUED', source: 'UPLOADED', customer_id: acme });
    expect(inv.lines).toHaveLength(1);
    // A second confirm is an invalid state; a stale version conflicts.
    expect((await owner.call('POST', `/sp/${spA1}/documents/${id}/confirm`, { ...body, customer_id: acme, expected_version: done.body.version })).status).toBe(409);
  });

  it('keeps a supplier bill as reviewed data and blocks the same supplier and number twice', async () => {
    const make = async (name: string) => {
      const up = await upload(owner, spA1, 'SUPPLIER_BILL', [{ name, bytes: pdf(bill()) }]);
      await owner.call('POST', `/sp/${spA1}/documents/scan`, { document_ids: [up.body.items[0].id] });
      await processor.drain();
      return up.body.items[0].id as string;
    };
    const body = (version: number) => ({ expected_version: version, number: '1450/26', issued_at: '2026-11-03', due_at: '2026-12-03', currency: 'BAM', total: '230.00', counterparty_name: 'Primjer Net d.o.o.', category: 'Usluge' });
    const a = await make('a.pdf');
    const ok = await owner.call('POST', `/sp/${spA1}/documents/${a}/confirm`, body((await detail(owner, spA1, a)).version));
    expect(ok.body).toMatchObject({ status: 'CONFIRMED', result: { entity: 'supplier_document', id: null } });
    const b = await make('b.pdf');
    const dup = await owner.call('POST', `/sp/${spA1}/documents/${b}/confirm`, body((await detail(owner, spA1, b)).version));
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({ code: 'DOCUMENT_DUPLICATE', params: { document_id: a } });
  });

  it('turns a bill of a STANDARD SP into a supplier invoice linked to the document (business 26.7)', async () => {
    await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`UPDATE sp SET tax_regime = 'STANDARD', small_entrepreneur = false WHERE id = ${spA2}`));
    const up = await upload(owner, spA2, 'SUPPLIER_BILL', [{ name: 'std.pdf', bytes: pdf(bill()) }]);
    const id = up.body.items[0].id as string;
    await owner.call('POST', `/sp/${spA2}/documents/scan`, { document_ids: [id] });
    await processor.drain();
    const body = { expected_version: (await detail(owner, spA2, id)).version, number: 'U-77', issued_at: '2026-11-03', due_at: '2026-12-03', currency: 'BAM', total: '234.00', vat_amount: '34.00', counterparty_name: 'Primjer Net d.o.o.' };
    expect((await owner.call('POST', `/sp/${spA2}/documents/${id}/confirm`, { ...body, vat_amount: '300.00' })).status).toBe(400);
    const ok = await owner.call('POST', `/sp/${spA2}/documents/${id}/confirm`, body);
    expect(ok.body).toMatchObject({ status: 'CONFIRMED', result: { entity: 'supplier_invoice' } });
    const si = (await owner.call('GET', `/sp/${spA2}/supplier-invoices/${ok.body.result.id}`)).body;
    expect(si).toMatchObject({ supplier_name: 'Primjer Net d.o.o.', number: 'U-77', net_amount: '200.00', vat_amount: '34.00', total: '234.00', vat_deductible: true });
    const [link] = (await h.t.db.runCrossFirm('test fixture', (tx) => tx.execute(sql`SELECT document_id FROM supplier_invoice WHERE id = ${si.id}`))).rows as { document_id: string }[];
    expect(link!.document_id).toBe(id);
  });

  it('discards a document and hides it', async () => {
    const up = await upload(owner, spA2, 'SUPPLIER_BILL', [{ name: 'odbaci.pdf', bytes: pdf(bill()) }]);
    const id = up.body.items[0].id;
    expect((await owner.call('DELETE', `/sp/${spA2}/documents/${id}`)).status).toBe(200);
    expect((await owner.call('GET', `/sp/${spA2}/documents/${id}`)).status).toBe(404);
    const list = (await owner.call('POST', `/sp/${spA2}/documents/query`, { first: 50 })).body.items as { id: string }[];
    expect(list.some((r) => r.id === id)).toBe(false);
  });
});

describe('access', () => {
  it('lists with the list compiler and isolates SPs, roles and firms', async () => {
    const list = await owner.call('POST', `/sp/${spA1}/documents/query`, { first: 100, filter: { and: [{ status: { in: ['CONFIRMED'] } }] }, sort: [{ field: 'created_at', direction: 'desc' }], include_total: true });
    expect(list.status).toBe(200);
    expect(list.body.items.every((r: { status: string }) => r.status === 'CONFIRMED')).toBe(true);
    expect(list.body.total).toBe(2);
    const id = list.body.items[0].id;
    expect((await other.call('GET', `/sp/${spA1}/documents/${id}`)).status).toBe(404);
    // The accountant is not assigned to SP A2; the SP user belongs to SP A1 only.
    expect((await accountant.call('POST', `/sp/${spA2}/documents/query`, { first: 10 })).status).toBe(403);
    expect((await spUser.call('POST', `/sp/${spA2}/documents/query`, { first: 10 })).status).toBe(404);
    expect((await spUser.call('GET', `/sp/${spA1}/documents/${id}`)).status).toBe(200);
    expect((await accountant.call('GET', `/sp/${spA1}/documents/${id}`)).status).toBe(200);
  });

  it('an SP user can quote and scan against the firm pool without seeing the ledger', async () => {
    const up = await upload(spUser, spA1, 'SUPPLIER_BILL', [{ name: 'sp.pdf', bytes: pdf(bill({ fields: { ...bill().fields, number: 'SP-1' } })) }]);
    const quote = await spUser.call('POST', `/sp/${spA1}/documents/quote`, { document_ids: [up.body.items[0].id] });
    expect(quote.status).toBe(200);
    expect(quote.body.balance).toBeGreaterThan(0);
    expect((await spUser.call('POST', '/firm/credits/ledger/query', { first: 5 })).status).toBe(403);
  });
});
