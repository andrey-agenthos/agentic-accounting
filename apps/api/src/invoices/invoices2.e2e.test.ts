import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { sarajevoToday } from '../config/today';
import { startHarness, type Harness } from '../test/harness';
import { StatementProcessor } from '../statements/processing/statement-processor';
import type { ParsedLine, ParsedStatement } from '../statements/ports';

/** Business spec 17.2: numbering, PDF, templates, proforma conversion, credit notes, sending (AC-17.2.1 to 17.2.7). */
let h: Harness;
let firmA: string, spA1: string;
let owner: ReturnType<Harness['client']>, accountant: ReturnType<Harness['client']>;
let processor: StatementProcessor;
let cust: string;

const hasPdftotext = spawnSync('pdftotext', ['-v']).error === undefined;
const line = (description = 'Usluga', quantity = '1', unit_price = '100.00') => ({ description, quantity, unit_price });
const body = (extra: Record<string, unknown> = {}) => ({ customer_id: cust, issued_at: '2026-12-07', due_at: '2026-12-22', lines: [line()], ...extra });
const create = (extra: Record<string, unknown> = {}) => owner.call('POST', `/sp/${spA1}/invoices`, body(extra));
const issue = async (extra: Record<string, unknown> = {}) => (await create({ issue: true, ...extra })).body;
const get = async (id: string) => (await owner.call('GET', `/sp/${spA1}/invoices/${id}`)).body;
const pdf = async (id: string) => (await owner.call('GET', `/sp/${spA1}/invoices/${id}/pdf`)).body as { filename: string; content_type: string; data_base64: string };
/** react-pdf stamps a creation date and a random id; strip them so two renders of the same invoice compare equal. */
const stable = (b64: string) => Buffer.from(b64, 'base64').toString('latin1')
  .replace(/\/(CreationDate|ModDate)\s*\([^)]*\)/g, '').replace(/\(D:[^)]*\)/g, '').replace(/\/ID\s*\[[^\]]*\]/g, '')
  .replace(/xref[\s\S]*?trailer/g, '').replace(/startxref\s+\d+/g, '').replace(/\/Length \d+/g, '');
const pdfText = (data_base64: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-pdf-'));
  const file = join(dir, 'x.pdf');
  writeFileSync(file, Buffer.from(data_base64, 'base64'));
  return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
};
const settings = async () => (await owner.call('GET', `/sp/${spA1}/settings`)).body;
const putSettings = async (patch: Record<string, unknown>) => {
  const cur = await settings();
  return owner.call('PUT', `/sp/${spA1}/settings`, { ...patch, expected_version: cur.version });
};
const summary = async () => (await owner.call('POST', `/sp/${spA1}/income-book/summary`, { year: 2026 })).body;

// Statement import (same path as the matching tests).
const ACCOUNT = '555-000-0012345-67';
function statement(lines: Array<Partial<ParsedLine> & Pick<ParsedLine, 'posted_at' | 'amount' | 'counterparty_name'>>, number: string): ParsedStatement {
  const full = lines.map((l, i) => ({ description: '', bank_reference: `BR-${number}-${i}`, ...l })) as ParsedLine[];
  const cents = (m: string) => Math.round(Number(m) * 100);
  const inn = full.filter((l) => !l.amount.startsWith('-')).reduce((s, l) => s + cents(l.amount), 0);
  const out = full.filter((l) => l.amount.startsWith('-')).reduce((s, l) => s - cents(l.amount), 0);
  const fmt = (c: number) => (c / 100).toFixed(2);
  return {
    bank_name: 'Nova banka', account_number: ACCOUNT, iban: null, statement_number: number, period_from: '2026-12-01', period_to: '2026-12-28', currency: 'BAM',
    opening_balance: '1000.00', closing_balance: fmt(100000 + inn - out), total_in: fmt(inn), total_out: fmt(out), warnings: [], lines: full,
  };
}
async function importStatement(s: ParsedStatement, salt: string) {
  const bytes = Buffer.from(`%PDF-1.4\n%${salt}\n%FAKE-STATEMENTS${JSON.stringify([s])}`);
  const urls = await accountant.call('POST', `/sp/${spA1}/statements/upload-urls`, { files: [{ file_name: `${salt}.pdf`, size_bytes: bytes.byteLength }] });
  const put = await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  expect(put.statusCode).toBe(204);
  await accountant.call('POST', `/sp/${spA1}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await h.t.db.runCrossFirm('test: move time', (tx) => tx.execute(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`));
  await processor.tick();
  const list = (await accountant.call('POST', `/sp/${spA1}/statements/query`, { first: 50 })).body.items as any[];
  return list.find((x) => x.statement_number === s.statement_number)!;
}

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  firmA = await h.fixtures.firm('Biro A');
  spA1 = await h.fixtures.sp(firmA, 'SP A1');
  await h.fixtures.member(firmA, 'owner@a.test', 'OWNER');
  const acc = await h.fixtures.member(firmA, 'acc@a.test', 'ACCOUNTANT');
  await h.fixtures.assign(firmA, spA1, acc);
  [owner, accountant] = [h.client(), h.client()];
  await owner.signIn('owner@a.test');
  await accountant.signIn('acc@a.test');
  cust = (await owner.call('POST', `/sp/${spA1}/customers`, {
    name: 'Acme d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4400000000001', address: 'Ulica 1', city: 'Banja Luka', email: 'racuni@acme.test',
  })).body.id;
});
afterAll(async () => { await h?.stop(); });

describe('numbering (AC-17.2.1, AC-17.2.2)', () => {
  it('suggests the next number per series, and a new year restarts at 001', async () => {
    const first = await issue();
    expect(first.number).toBe('001/2026');
    const next = (await owner.call('POST', `/sp/${spA1}/invoices/next-number`, { type: 'INVOICE', issued_at: '2026-12-08' })).body;
    expect(next.number).toBe('002/2026');
    const nextYear = (await owner.call('POST', `/sp/${spA1}/invoices/next-number`, { type: 'INVOICE', issued_at: '2027-01-02' })).body;
    expect(nextYear.number).toBe('001/2027');
  });

  it('follows the pattern and width set in the SP settings', async () => {
    const res = await putSettings({ invoice_number_pattern: 'F-{YY}-{N}', number_width: 4 });
    expect(res.status).toBe(200);
    const inv = await issue();
    expect(inv.number).toMatch(/^F-26-\d{4}$/);
    await putSettings({ invoice_number_pattern: '{N}/{YYYY}', number_width: 3 });
  });

  it('a taken hand-typed number is a 409 that carries the next free one', async () => {
    const taken = await create({ issue: true, number: '001/2026' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('INVOICE_NUMBER_TAKEN');
    expect(taken.body.error.params?.suggested).toMatch(/\/2026$/);
  });

  it('concurrent issues never share a number', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => create({ issue: true })));
    expect(results.every((r) => r.status === 201 || r.status === 200)).toBe(true);
    const numbers = results.map((r) => r.body.number as string);
    expect(new Set(numbers).size).toBe(6);
  });
});

describe('the PDF and templates (AC-17.2.3, AC-17.2.4)', () => {
  it.skipIf(!hasPdftotext)('is a real PDF whose text can be selected', async () => {
    const inv = await issue({ lines: [line('Konsalting usluge decembar', '2', '150.00')] });
    const file = await pdf(inv.id);
    expect(file.content_type).toBe('application/pdf');
    expect(file.filename).toContain('.pdf');
    const bytes = Buffer.from(file.data_base64, 'base64');
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(2000);
    const text = pdfText(file.data_base64);
    expect(text).toContain(inv.number);
    expect(text).toContain('Konsalting usluge decembar');
    expect(text).toContain('Acme d.o.o.');
    expect(text).toContain('300,00');
  });

  it('changing the template in the settings changes the next PDF, and an invoice with its own override is unaffected', async () => {
    await putSettings({ template: 'classic' });
    const pinned = await issue({ template: 'classic', accent_color: '#000000' });
    const floating = await issue();
    const before = stable((await pdf(floating.id)).data_base64);
    const pinnedBefore = stable((await pdf(pinned.id)).data_base64);
    expect(stable((await pdf(floating.id)).data_base64)).toEqual(before);
    expect((await putSettings({ template: 'modern', accent_color: '#C2410C' })).status).toBe(200);
    expect(stable((await pdf(floating.id)).data_base64)).not.toEqual(before);
    expect(stable((await pdf(pinned.id)).data_base64)).toEqual(pinnedBefore);
    expect((await get(pinned.id)).template).toBe('classic');
    await putSettings({ template: 'classic', accent_color: '' });
  });

  it('previews a draft and a sample without saving anything', async () => {
    const before = (await owner.call('POST', `/sp/${spA1}/invoices/query`, { first: 200 })).body.items.length;
    const draft = await owner.call('POST', `/sp/${spA1}/invoices/preview-pdf`, { draft: body() });
    expect(draft.status).toBe(200);
    expect(Buffer.from(draft.body.data_base64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const sample = await owner.call('POST', `/sp/${spA1}/invoices/preview-pdf`, { template: 'modern', accent_color: '#112233' });
    expect(sample.status).toBe(200);
    expect((await owner.call('POST', `/sp/${spA1}/invoices/query`, { first: 200 })).body.items.length).toBe(before);
  });
});

describe('proforma conversion (AC-17.2.5)', () => {
  it('turns a proforma into an invoice, links both ways, and cannot be converted twice', async () => {
    const pro = await issue({ type: 'PROFORMA' });
    expect(pro.number).toMatch(/^P-/);
    const done = await owner.call('POST', `/sp/${spA1}/invoices/${pro.id}/convert`, { expected_version: pro.version });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ type: 'INVOICE', amount: pro.amount });
    expect(done.body.proforma?.id).toBe(pro.id);
    const old = await get(pro.id);
    expect(old.status).toBe('CONVERTED');
    expect(old.converted_invoice?.id).toBe(done.body.id);
    const again = await owner.call('POST', `/sp/${spA1}/invoices/${pro.id}/convert`, { expected_version: old.version });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
  });

  it('duplicates an invoice into a fresh draft', async () => {
    const inv = await issue({ lines: [line('Ponovljiva usluga', '1', '77.00')] });
    const dup = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/duplicate`, {});
    expect(dup.status).toBe(200);
    expect(dup.body).toMatchObject({ status: 'DRAFT', number: null, amount: '77.00' });
  });
});

describe('credit notes (AC-17.2.6, AC-17.2.7)', () => {
  it('cancels an unpaid invoice that is credited in full, and it leaves the receivables', async () => {
    const inv = await issue({ lines: [line('Za storno', '1', '500.00')] });
    const note = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/credit-notes`, { issued_at: '2026-12-08', expected_version: inv.version });
    expect(note.status).toBe(200);
    expect(note.body).toMatchObject({ type: 'CREDIT_NOTE', amount: '500.00' });
    expect(note.body.number).toMatch(/^KO-/);
    const after = await get(inv.id);
    expect(after).toMatchObject({ status: 'CANCELLED', status_reason: 'CREDIT_NOTE', open_amount: '0.00' });
  });

  it('refuses a credit above what is left to credit', async () => {
    const inv = await issue({ lines: [line('Mala', '1', '100.00')] });
    const over = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/credit-notes`, {
      issued_at: '2026-12-08', lines: [line('Previše', '1', '150.00')], expected_version: inv.version,
    });
    expect(over.status).toBe(400);
  });

  it('a paid invoice keeps its status; the refund is a negative income entry on the day the bank line settles it', async () => {
    const inv = await issue({ lines: [line('Plaćena usluga', '1', '1000.00')] });
    const paid = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/payments`, { paid_on: '2026-12-10', add_to_book: true, expected_version: inv.version });
    expect(paid.status).toBe(200);
    const incomeBefore = (await summary()).totals.total;

    const note = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/credit-notes`, {
      issued_at: '2026-12-12', lines: [line('Povrat dijela', '1', '300.00')], expected_version: paid.body.version,
    });
    expect(note.status).toBe(200);
    expect(note.body).toMatchObject({ type: 'CREDIT_NOTE', amount: '300.00', refund_due: '300.00' });
    const after = await get(inv.id);
    expect(after).toMatchObject({ status: 'PAID', net_amount: '700.00' });

    // The bank pays the 300.00 back; the accountant ties the line to the credit note.
    const s = await importStatement(statement([{ posted_at: '2026-12-15', amount: '-300.00', counterparty_name: 'ACME DOO', description: 'Povrat po KO' }], 'REF-1'), 'ref1');
    const lines = (await accountant.call('POST', `/sp/${spA1}/transactions/query`, { first: 50 })).body.items as any[];
    const bankLine = lines.find((l) => l.statement === 'REF-1')!;
    const decided = await accountant.call('POST', `/sp/${spA1}/transactions/${bankLine.id}/decide`, {
      expected_version: bankLine.version, action: 'CHOOSE', class: 'REFUND_OUT', allocations: [{ invoice_id: note.body.id, amount: '300.00' }],
    });
    expect(decided.body.error ?? decided.status).toBe(200);
    const fresh = (await accountant.call('POST', `/sp/${spA1}/statements/query`, { first: 50 })).body.items.find((x: any) => x.id === s.id);
    const booked = await accountant.call('POST', `/sp/${spA1}/statements/${s.id}/book`, { expected_version: fresh.version });
    expect(booked.status).toBe(200);

    const entries = (await owner.call('POST', `/sp/${spA1}/income-book/query`, { first: 100 })).body.items as any[];
    const refunds = entries.filter((e) => e.source === 'REFUND');
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ total: '-300.00', posted_at: '2026-12-15' });
    expect((await get(inv.id)).status).toBe('PAID');
    expect((await get(note.body.id)).refund_due).toBe('0.00');
    expect(Number((await summary()).totals.total)).toBeCloseTo(Number(incomeBefore) - 300, 2);
    // Refunded: the credit note can no longer be corrected.
    const refunded = await get(note.body.id);
    const late = await owner.call('PUT', `/sp/${spA1}/credit-notes/${note.body.id}`, { issued_at: '2026-12-12', lines: [line('Povrat dijela', '1', '200.00')], expected_version: refunded.version });
    expect(late.body.error?.code).toBe('INVALID_STATE');
  });

  it('corrects a credit note: number kept, the invoice it had cancelled opens again for what is left', async () => {
    const inv = await issue({ lines: [line('Za ispravku', '2', '250.00')] });
    const note = (await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/credit-notes`, { issued_at: '2026-12-08', expected_version: inv.version })).body;
    expect((await get(inv.id)).status).toBe('CANCELLED');
    const url = `/sp/${spA1}/credit-notes/${note.id}`;
    expect((await owner.call('PUT', url, { issued_at: '2026-12-09', lines: [line('Za ispravku', '3', '250.00')], expected_version: note.version })).status).toBe(400);
    expect((await owner.call('PUT', url, { issued_at: '2026-12-09', expected_version: note.version + 5 })).status).toBe(409);
    const fixed = await owner.call('PUT', url, { issued_at: '2026-12-09', reason: 'Jedna stavka', lines: [line('Za ispravku', '1', '250.00')], expected_version: note.version });
    expect(fixed.status).toBe(200);
    expect(fixed.body).toMatchObject({ type: 'CREDIT_NOTE', number: note.number, amount: '250.00', issued_at: '2026-12-09', notes: 'Jedna stavka' });
    expect(await get(inv.id)).toMatchObject({ status: 'ISSUED', status_reason: null, credited_amount: '250.00', net_amount: '250.00', open_amount: '250.00' });
    // Back to the whole invoice: cancelled again.
    const whole = (await owner.call('PUT', url, { issued_at: '2026-12-09', expected_version: fixed.body.version })).body;
    expect(whole.amount).toBe('500.00');
    expect((await get(inv.id)).status).toBe('CANCELLED');
    expect((await owner.call('PUT', `/sp/${spA1}/credit-notes/${inv.id}`, { issued_at: '2026-12-09', expected_version: 1 })).status).toBe(409);
  });
});

describe('customer list figures', () => {
  it('counts issued invoices, sums what is open and shows the last issue date', async () => {
    await issue({ lines: [line('Mjesecna usluga', '1', '321.00')] });
    const items = (await owner.call('POST', `/sp/${spA1}/customers/query`, { first: 50 })).body.items as any[];
    const row = items.find((c) => c.id === cust);
    expect(row.invoices_count).toBeGreaterThanOrEqual(1);
    expect(Number(row.open_amount)).toBeGreaterThanOrEqual(321);
    // A proforma converted earlier in this file without an issue date is dated today (invoices.service), so the latest is the later of the two.
    const today = sarajevoToday();
    expect(row.last_invoice_at).toBe(today > '2026-12-07' ? today : '2026-12-07');
  });
});

describe('sending (Q-IN-01)', () => {
  it('suggests recipient, subject and text from the customer and the SP', async () => {
    const inv = await issue();
    const def = (await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/send-defaults`, { kind: 'INVOICE' })).body;
    expect(def.to).toEqual(['racuni@acme.test']);
    expect(def.subject).toContain(inv.number);
    expect(def.message.length).toBeGreaterThan(10);
    // The text names the invoice total, not what is still open (an already paid invoice would read 0.00).
    expect(def.message).toContain(String(inv.amount));
  });

  it('mails the PDF attached, logs it, and moves an issued invoice to sent', async () => {
    const inv = await issue();
    h.mail.outbox.length = 0;
    const res = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/send`, {
      kind: 'INVOICE', to: ['racuni@acme.test'], cc: [], subject: `Faktura ${inv.number}`, message: 'U prilogu je faktura.', expected_version: inv.version,
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SENT');
    expect(res.body.emails[0]).toMatchObject({ status: 'SENT', kind: 'INVOICE' });
    const mail = h.mail.last('racuni@acme.test')!;
    expect(mail.subject).toContain(inv.number);
    expect(mail.attachments?.[0]?.filename).toContain('.pdf');
    expect(mail.fromName).toBeTruthy();
  });

  it('a reminder is mailed without changing the status, and a bad address is rejected', async () => {
    const inv = await issue();
    const sent = (await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/send`, {
      kind: 'INVOICE', to: ['racuni@acme.test'], cc: [], subject: 'S', message: 'M', expected_version: inv.version,
    })).body;
    const reminder = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/send`, {
      kind: 'REMINDER', to: ['racuni@acme.test'], cc: [], subject: 'Opomena', message: 'Molimo uplatu.', expected_version: sent.version,
    });
    expect(reminder.status).toBe(200);
    expect(reminder.body.status).toBe('SENT');
    expect(reminder.body.emails).toHaveLength(2);
    const bad = await owner.call('POST', `/sp/${spA1}/invoices/${inv.id}/send`, {
      kind: 'INVOICE', to: ['not-an-email'], cc: [], subject: 'S', message: 'M', expected_version: reminder.body.version,
    });
    expect(bad.status).toBe(400);
  });

  it('a draft cannot be sent', async () => {
    const draft = (await create()).body;
    const res = await owner.call('POST', `/sp/${spA1}/invoices/${draft.id}/send`, {
      kind: 'INVOICE', to: ['racuni@acme.test'], cc: [], subject: 'S', message: 'M', expected_version: draft.version,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });
});

describe('SP settings for documents', () => {
  it('round-trips pattern, width, template and rejects a bad pattern or width', async () => {
    const ok = await putSettings({ credit_note_number_pattern: 'KO-{N}/{YYYY}', show_bam_equivalent: false });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ credit_note_number_pattern: 'KO-{N}/{YYYY}', show_bam_equivalent: false });
    expect((await putSettings({ invoice_number_pattern: 'bez-brojaca' })).status).toBe(400);
    expect((await putSettings({ number_width: 12 })).status).toBe(400);
    await putSettings({ show_bam_equivalent: true });
  });
});
