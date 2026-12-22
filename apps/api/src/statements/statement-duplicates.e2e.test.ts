import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import { FakeStatementDuplicates } from './adapters/fake-duplicates';
import type { DuplicateKind, ParsedStatement } from './ports';
import { StatementProcessor } from './processing/statement-processor';
import { StatementBackfill } from './statement-backfill';

/** Nothing is booked before VorxOS was asked whether the statement repeats another one (business 11.5). */
let h: Harness;
let firm: string;
let owner: ReturnType<Harness['client']>;
let processor: StatementProcessor;
let source: FakeStatementDuplicates;

const q = <T = any>(text: ReturnType<typeof sql>) => h.t.db.runCrossFirm('test', async (tx) => (await tx.execute(text)).rows as T[]);
type Line = [day: string, amount: string, who: string];
let n = 0;
/** The bank's card view and monthly view name the payer differently, so our own line check does not see the repeat. */
function statement(doc: string, lines: Line[], over: Partial<ParsedStatement> = {}): ParsedStatement {
  const total = lines.reduce((s, l) => s + Math.round(Number(l[1]) * 100), 0) / 100;
  return {
    document_id: doc, bank_name: 'NLB', account_number: '562-000-0000001-11', iban: null, statement_number: doc, period_from: '2026-10-01', period_to: '2026-10-31', currency: 'BAM',
    opening_balance: '0.00', closing_balance: total.toFixed(2), total_in: total.toFixed(2), total_out: '0.00', warnings: [],
    lines: lines.map(([posted_at, amount, counterparty_name]) => ({ posted_at, amount, counterparty_name, description: '', bank_reference: null })), ...over,
  };
}
const pair = (id: string, a: string, b: string, kind: DuplicateKind = 'SAME_STATEMENT') => {
  const side = (documentId: string) => ({ documentId, jobId: `job-${documentId}`, periodFrom: '2026-10-01', periodTo: '2026-10-31', statementNumber: documentId, currency: 'BAM' });
  return { id, kind, statements: [side(a), side(b)] as [ReturnType<typeof side>, ReturnType<typeof side>] };
};
async function upload(sp: string, ...statements: ParsedStatement[]) {
  const bytes = Buffer.from(`%PDF-1.4\n%${++n}\n%FAKE-STATEMENTS${JSON.stringify(statements)}`);
  const urls = await owner.call('POST', `/sp/${sp}/statements/upload-urls`, { files: [{ file_name: `izvod-${n}.pdf`, size_bytes: bytes.byteLength }] });
  await h.fastify.inject({ method: 'PUT', url: urls.body.uploads[0].url, headers: { 'content-type': 'application/pdf' }, payload: bytes });
  await owner.call('POST', `/sp/${sp}/statements`, { upload_ids: [urls.body.uploads[0].upload_id] });
  await q(sql`UPDATE statement_upload SET started_at = started_at - interval '2 minutes' WHERE started_at IS NOT NULL`);
  await processor.tick();
}
const find = async (sp: string, number: string) => ((await owner.call('POST', `/sp/${sp}/statements/query`, { first: 50 })).body.items as any[]).find((x) => x.statement_number === number);
const detail = async (sp: string, number: string) => (await owner.call('GET', `/sp/${sp}/statements/${(await find(sp, number)).id}`)).body;
const later = () => q(sql`UPDATE statement SET duplicate_checked_at = duplicate_checked_at - interval '1 hour' WHERE duplicate_checked_at IS NOT NULL`);
const answerIncome = async (sp: string) => {
  for (const l of (await owner.call('POST', `/sp/${sp}/review/query`, { first: 50 })).body.items as any[]) {
    const r = await owner.call('POST', `/sp/${sp}/transactions/${l.id}/decide`, { expected_version: l.version, action: 'CHOOSE', class: 'INCOME_NO_INVOICE' });
    expect(r.body.error ?? r.status).toBe(200);
  }
};
const income = async (sp: string) => (await q<{ total: string }>(sql`SELECT total::text AS total FROM income_entry WHERE sp_id = ${sp} AND status = 'ACTIVE' ORDER BY income_entry.total`)).map((r) => r.total);

beforeAll(async () => {
  h = await startHarness();
  processor = h.app.get(StatementProcessor, { strict: false });
  source = h.app.get(FakeStatementDuplicates, { strict: false });
  firm = await h.fixtures.firm('Biro A');
  await h.fixtures.member(firm, 'owner@a.test', 'OWNER');
  owner = h.client();
  await owner.signIn('owner@a.test');
}, 120_000);
afterAll(async () => { await h?.stop(); });
beforeEach(() => { source.pairs = []; source.unreachable = false; });

const MONTH: Line[] = [['2026-10-05', '500.00', 'ALFA'], ['2026-10-06', '700.00', 'BETA']];
const CARD: Line[] = [['2026-10-07', '500.00', 'ALFA DOO BANJA LUKA'], ['2026-10-08', '700.00', 'BETA DOO']];

describe('a second view of a booked month', () => {
  it('is held with the reason and the other statement; the button refuses it; deleting the first books it', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Views');
    await upload(sp, statement('v-month', MONTH));
    await answerIncome(sp);
    expect(await income(sp)).toEqual(['500.00', '700.00']);

    source.pairs = [pair('p1', 'v-card', 'v-month')];
    await upload(sp, statement('v-card', CARD));
    const held = await detail(sp, 'v-card');
    expect(held).toMatchObject({ status: 'PARSED', bookable: false, blocked_by: 'DUPLICATE_STATEMENT', duplicates: [{ statement_number: 'v-month', status: 'BOOKED', kind: 'SAME_STATEMENT' }] });
    const refused = await owner.call('POST', `/sp/${sp}/statements/${held.id}/book`, { expected_version: held.version });
    expect(refused.body.error).toMatchObject({ code: 'STATEMENT_NOT_BOOKABLE', params: { reason: 'DUPLICATE_STATEMENT' } });
    await answerIncome(sp); // answers are kept, but nothing reaches the books
    expect(await income(sp)).toEqual(['500.00', '700.00']);

    await owner.call('DELETE', `/sp/${sp}/statements/${(await find(sp, 'v-month')).id}`);
    expect(await income(sp)).toEqual([]);
    // VorxOS may still list the pair (its copy is deleted later): the deleted side no longer counts.
    await processor.tick();
    expect((await find(sp, 'v-card')).status).toBe('BOOKED');
    expect(await income(sp)).toEqual(['500.00', '700.00']);
  });

  it('two copies in one file: both wait, and deleting either books the other', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Both new');
    source.pairs = [pair('p2', 'n-1', 'n-2')];
    await upload(sp, statement('n-1', MONTH), statement('n-2', CARD));
    expect([(await detail(sp, 'n-1')).blocked_by, (await detail(sp, 'n-2')).blocked_by]).toEqual(['DUPLICATE_STATEMENT', 'DUPLICATE_STATEMENT']);
    await owner.call('DELETE', `/sp/${sp}/statements/${(await find(sp, 'n-2')).id}`);
    await processor.tick();
    expect((await find(sp, 'n-1')).status).toBe('BOOKED');
  });

  it('"count both" books it, tells VorxOS, and is refused for a statement nothing holds back', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Count both');
    await upload(sp, statement('c-1', MONTH));
    source.pairs = [pair('p3', 'c-1', 'c-2', 'OVERLAP')];
    await upload(sp, statement('c-2', CARD));
    const held = await detail(sp, 'c-2');
    expect(held.duplicates).toMatchObject([{ kind: 'OVERLAP' }]);
    const r = await owner.call('POST', `/sp/${sp}/statements/${held.id}/count-both`);
    expect(r.body.error ?? r.status).toBe(200);
    await processor.tick();
    expect((await find(sp, 'c-2')).status).toBe('BOOKED');
    expect(source.dismissed).toContain('p3');
    expect((await owner.call('POST', `/sp/${sp}/statements/${held.id}/count-both`)).status).toBe(409);
  });

  it('identical lines were skipped by our own check: they come back when the first statement is deleted, once', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Revive');
    await upload(sp, statement('r-1', MONTH));
    await answerIncome(sp);
    source.pairs = [pair('p4', 'r-1', 'r-2')];
    await upload(sp, statement('r-2', MONTH));
    // A third with one line of its own, booked: one shared row is no pair for VorxOS.
    await upload(sp, statement('r-3', [MONTH[0]!, ['2026-10-20', '9.00', 'GAMA']]));
    expect((await detail(sp, 'r-2')).summary.SKIPPED_OVERLAP).toBe(2);
    expect(await detail(sp, 'r-3')).toMatchObject({ status: 'BOOKED', summary: { SKIPPED_OVERLAP: 1 } });
    await owner.call('DELETE', `/sp/${sp}/statements/${(await find(sp, 'r-1')).id}`);
    await processor.tick();
    expect(await detail(sp, 'r-2')).toMatchObject({ status: 'BOOKED', summary: { SKIPPED_OVERLAP: 0 } });
    expect((await detail(sp, 'r-3')).summary.SKIPPED_OVERLAP).toBe(1); // r-2 has that line now
    await answerIncome(sp);
    expect(await income(sp)).toEqual(['9.00', '500.00', '700.00']);
  });
});

describe('never blind', () => {
  it('VorxOS cannot answer: not booked, says it is being checked, and books at the next answer', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Down');
    source.unreachable = true;
    await upload(sp, statement('d-1', MONTH));
    expect(await detail(sp, 'd-1')).toMatchObject({ status: 'PARSED', bookable: false, blocked_by: 'DUPLICATE_CHECK' });
    const asked = source.asked;
    await processor.tick();
    expect(source.asked).toBe(asked); // not again at once
    source.unreachable = false;
    await later();
    await processor.tick();
    expect((await find(sp, 'd-1')).status).toBe('BOOKED');
  });

  it('nothing waiting: VorxOS is not asked', async () => {
    const asked = source.asked;
    await processor.tick();
    expect(source.asked).toBe(asked);
  });

  it('a pair with another SP or a stranger holds nothing back and is not shown', async () => {
    const [a, b] = [await h.fixtures.sp(firm, 'SP Mine'), await h.fixtures.sp(firm, 'SP Theirs')];
    source.pairs = [pair('x1', 'm-1', 't-1'), pair('x2', 'm-1', 'somebody-else')];
    await upload(b, statement('t-1', MONTH));
    await upload(a, statement('m-1', MONTH));
    expect(await detail(a, 'm-1')).toMatchObject({ status: 'BOOKED', duplicates: [] });
    expect((await find(b, 't-1')).status).toBe('BOOKED');
  });

  it('a held warning first: resolving it does not get past an open pair', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Warned');
    await upload(sp, statement('w-1', MONTH));
    source.pairs = [pair('w', 'w-1', 'w-2')];
    await upload(sp, statement('w-2', CARD, { warnings: [{ code: 'LOW_CONFIDENCE', row: 1 }] }));
    const s = await detail(sp, 'w-2');
    expect(s.blocked_by).toBe('OPEN_WARNINGS');
    expect((await owner.call('POST', `/sp/${sp}/statements/${s.id}/warnings/0/resolve`)).body).toMatchObject({ status: 'PARSED', blocked_by: 'DUPLICATE_STATEMENT' });
    await processor.tick();
    expect((await find(sp, 'w-2')).status).toBe('PARSED');
  });
});

describe('statements imported before this', () => {
  /** As they are in the database after the migration: no document id, never asked. */
  const old = async (sp: string) => {
    source.unreachable = true;
    await upload(sp, statement('o-1', MONTH));
    await upload(sp, statement('o-2', CARD));
    await upload(sp, statement('o-3', [['2026-10-15', '3.00', 'DELTA']]));
    await q(sql`UPDATE statement SET duplicate_check = NULL, duplicate_checked_at = NULL, provider_document_id = NULL WHERE sp_id = ${sp}`);
    source.unreachable = false;
    const jobs = await q<{ n: string; job: string }>(sql`SELECT s.statement_number AS n, u.provider_job_id AS job FROM statement s JOIN statement_upload u ON u.id = s.upload_id WHERE s.sp_id = ${sp}`);
    const p = pair('o', 'o-1', 'o-2');
    // Only the job ties them; the second one's header was corrected at VorxOS since.
    p.statements[0].jobId = jobs.find((j) => j.n === 'o-1')!.job;
    p.statements[1].jobId = jobs.find((j) => j.n === 'o-2')!.job;
    p.statements[1].statementNumber = 'corrected';
    source.pairs = [p];
  };

  it('no pass touches them by itself; the button asks first and then the statement books itself', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Old button');
    await old(sp);
    await processor.tick();
    const s = await detail(sp, 'o-3');
    expect(s).toMatchObject({ status: 'PARSED', bookable: true, blocked_by: null });
    const r = await owner.call('POST', `/sp/${sp}/statements/${s.id}/book`, { expected_version: s.version });
    expect(r.body).toMatchObject({ status: 'PARSED', blocked_by: 'DUPLICATE_CHECK' });
    await processor.tick();
    expect((await find(sp, 'o-3')).status).toBe('BOOKED');
  });

  it('the existing-data pass books the clear one, holds the pair and reports it; without an answer it writes nothing', async () => {
    const sp = await h.fixtures.sp(firm, 'SP Old pass');
    await old(sp);
    const pass = async (apply: boolean) => (await h.app.get(StatementBackfill, { strict: false }).run({ apply, firmId: firm })).find((x) => x.sp_id === sp)!;
    source.unreachable = true;
    expect(await pass(true)).toMatchObject({ error: expect.stringContaining('unreachable') });
    expect((await find(sp, 'o-3')).status).toBe('PARSED');
    source.unreachable = false;
    const planned = await pass(false);
    expect(planned.changes).toMatchObject({ statements_booked: 1, statements_blocked: 2, statements_duplicate: 2 });
    expect((await find(sp, 'o-3')).status).toBe('PARSED');
    expect((await pass(true)).changes).toEqual(planned.changes);
    expect((await detail(sp, 'o-1')).blocked_by).toBe('DUPLICATE_STATEMENT');
    expect((await find(sp, 'o-3')).status).toBe('BOOKED');
  });
});
