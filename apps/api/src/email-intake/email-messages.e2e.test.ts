import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, sql } from '@sp/db';
import { startHarness, type Harness } from '../test/harness';
import type { ParsedStatement } from '../statements/ports';
import { FakeDocumentParser } from '../statements/adapters/fake-parser';
import { StatementPurger } from '../statements/processing/statement-purger';
import { EmailStatementImporter } from './email-statement-importer';
import { EmailMessagesService } from './email-messages.service';
import { FakeEmailIntakeProvider } from './ports';

type EventType = 'EMAIL_HELD' | 'EMAIL_IMPORTED' | 'EMAIL_REJECTED' | 'EMAIL_DISCARDED';
type LegacyEvent = { id: string; type: EventType; inbox_address: string; job_id?: string; message: { id: string; from: string; subject: string; received_at: string; reason: string | null; attachments: { filename: string; size: number; outcome: null }[] } };

/** Held mail and its decisions (business 25.4, AC-25.2; tech 12.3, 12.5, 12.8). */
const SECRET = 'vorxos-webhook-secret-for-tests';
let h: Harness;
let provider: FakeEmailIntakeProvider;
let service: EmailMessagesService;
let firm: string, sp1: string, sp2: string;
let owner: ReturnType<Harness['client']>, acc: ReturnType<Harness['client']>, spUser: ReturnType<Harness['client']>, other: ReturnType<Harness['client']>;
let address: string, otherAddress: string, otherFirm: string;

const sign = (raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`;
};
const post = (event: unknown, opts: { signed?: boolean } = {}) => {
  const raw = JSON.stringify(event);
  return h.fastify.inject({
    method: 'POST', url: '/api/webhooks/vorxos/email', payload: raw,
    headers: { 'content-type': 'application/json', 'x-vorxos-signature': opts.signed === false ? 't=1,v1=00' : sign(raw) },
  });
};
const event = (type: EventType, p: { inbox?: string; id?: string; from: string; subject?: string; reason?: string | null; files?: string[] }): LegacyEvent => ({
  id: `evt_${newId()}`, type, inbox_address: p.inbox ?? address,
  message: { id: p.id ?? `msg_${newId()}`, from: p.from, subject: p.subject ?? 'Izvod', received_at: new Date().toISOString(), reason: p.reason ?? null, attachments: (p.files ?? ['izvod.pdf']).map((filename) => ({ filename, size: 52_000, outcome: null })) },
});
/** What the inbox would do with mail from `from`, delivered as the event it would send. */
async function arrive(from: string, over: { inbox?: string; firmId?: string; files?: string[]; subject?: string } = {}) {
  const outcome = provider.outcomeFor(over.firmId ?? firm, from);
  const ev = event(outcome.type, { from, reason: outcome.reason, ...over });
  const res = await post(ev);
  expect(res.statusCode).toBe(200);
  return ev.message.id;
}
const listAll = async (c = owner, filter: unknown = undefined) => (await c.call('POST', '/firm/email-messages/query', { first: 100, ...(filter ? { filter } : {}) })).body.items as { id: string; from_address: string; status: string; reason: string | null; file_names: string; expires_at: string | null }[];
const byFrom = async (from: string) => (await listAll()).filter((m) => m.from_address === from);
const sys = (fn: (tx: any) => Promise<any>): Promise<any> => h.t.db.runCrossFirm('test', fn);
/** VorxOS's own envelope (R25 V-4): the inbox by id, the message under `data.email_message`. */
const real = (type: EventType, p: { inboxId: string; id?: string; from: string; reason?: string | null; jobId?: string; files?: string[] }) => ({
  id: `evt_${newId()}`, type, created_at: new Date().toISOString(),
  data: {
    email_message: { id: p.id ?? `msg_${newId()}`, inbox_id: p.inboxId, group_id: 'grp', from: p.from, subject: 'Izvod za novembar', received_at: new Date().toISOString(), status: type.slice(6),
      attachments: (p.files ?? ['izvod.pdf']).map((filename, index) => ({ index, filename, size: 61_000, outcome: 'OK' })) },
    client_group: { id: 'grp', external_ref: firm },
    ...(p.reason ? { reason: p.reason } : {}), ...(p.jobId ? { job_id: p.jobId } : {}),
  },
});
const vorxosIdOf = async (id: string) => ((await sys((tx) => tx.execute(sql`SELECT vorxos_message_id FROM email_message WHERE id = ${id}`))).rows[0] as { vorxos_message_id: string }).vorxos_message_id;
const inboxIdOf = async (firmId: string) => ((await sys((tx) => tx.execute(sql`SELECT vorxos_inbox_id FROM email_intake WHERE firm_id = ${firmId}`))).rows[0] as { vorxos_inbox_id: string }).vorxos_inbox_id;
const ACCOUNT_1 = '5551000012345678';
const statement = (account: string, no: string): ParsedStatement => ({
  bank_name: 'Nova banka', account_number: account, iban: null, statement_number: no, period_from: '2026-11-01', period_to: '2026-11-30', currency: 'BAM',
  opening_balance: '100.00', closing_balance: '150.00', total_in: '50.00', total_out: '0.00', warnings: [],
  lines: [{ posted_at: '2026-11-10', value_date: null, amount: '50.00', description: 'Uplata po fakturi 12/2026', counterparty_name: 'Drina Trade d.o.o.', counterparty_account: null, reference: null, bank_reference: `ref-${no}`, fee: null, balance_after: '150.00', revenue_code: null, tax_period_from: null, tax_period_to: null }],
});
const messageRow = async (vorxosId: string) => (await sys((tx) => tx.execute(sql`SELECT status, reason, import_state, import_note, vorxos_job_id FROM email_message WHERE vorxos_message_id = ${vorxosId}`))).rows[0] as
  { status: string; reason: string | null; import_state: string | null; import_note: Record<string, unknown> | null; vorxos_job_id: string | null };

beforeAll(async () => {
  h = await startHarness({ env: { VORXOS_WEBHOOK_SECRET: SECRET } });
  provider = h.app.get(FakeEmailIntakeProvider);
  service = h.app.get(EmailMessagesService);
  firm = await h.fixtures.firm('Biro Marić');
  sp1 = await h.fixtures.sp(firm, 'SP Jedan');
  sp2 = await h.fixtures.sp(firm, 'SP Dva');
  await h.fixtures.member(firm, 'owner@m.test', 'OWNER');
  const accId = await h.fixtures.member(firm, 'acc@m.test', 'ACCOUNTANT');
  await h.fixtures.assign(firm, sp1, accId);
  await h.fixtures.spUser(firm, sp1, 'sp@m.test');
  otherFirm = await h.fixtures.firm('Drugi Biro');
  await h.fixtures.member(otherFirm, 'other@m.test', 'OWNER');
  [owner, acc, spUser, other] = [h.client(), h.client(), h.client(), h.client()];
  await owner.signIn('owner@m.test');
  await acc.signIn('acc@m.test');
  await spUser.signIn('sp@m.test');
  await other.signIn('other@m.test');
  address = (await owner.call('GET', '/firm/email-intake')).body.address;
  otherAddress = (await other.call('GET', '/firm/email-intake')).body.address;
});
afterAll(async () => { await h?.stop(); });

describe('the VorxOS email webhook', () => {
  it('rejects a bad signature and a malformed event, and drops mail for unknown addresses', async () => {
    expect((await post(event('EMAIL_HELD', { from: 'x@y.ba' }), { signed: false })).statusCode).toBe(401);
    expect((await post({ type: 'EMAIL_HELD' })).statusCode).toBe(400);
    const unknown = await post(event('EMAIL_HELD', { from: 'x@y.ba', inbox: 'nepostojeci@in.example.test' }));
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toMatchObject({ status: 'unknown_inbox' });
    expect((await listAll()).length).toBe(0);
  });

  it('is 503 without the secret', async () => {
    const h2 = await startHarness();
    try {
      const res = await h2.fastify.inject({ method: 'POST', url: '/api/webhooks/vorxos/email', payload: '{}', headers: { 'content-type': 'application/json' } });
      expect(res.statusCode).toBe(503);
    } finally { await h2.stop(); }
  });

  it('records a held message once, however often it is delivered (AC-25.2)', async () => {
    const ev = event('EMAIL_HELD', { from: 'Nepoznat@Firma.BA', reason: 'UNVERIFIED_SENDER', files: ['a.pdf', 'b.png'] });
    expect((await post(ev)).json()).toMatchObject({ status: 'applied' });
    expect((await post(ev)).json()).toMatchObject({ status: 'duplicate' });
    const rows = await byFrom('nepoznat@firma.ba');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'HELD', reason: 'UNVERIFIED_SENDER', file_names: 'a.pdf, b.png' });
    expect((await owner.call('GET', '/firm/email-messages/waiting')).body).toEqual({ held: 1 });
    expect((await owner.call('GET', '/firm/email-intake')).body.last_received_at).not.toBeNull();
    await owner.call('POST', `/firm/email-messages/${rows[0]!.id}/decline`);
  });

  it('tells the owner once an hour that mail is waiting', async () => {
    await post(event('EMAIL_HELD', { from: 'prvi@nepoznat.ba', reason: 'UNVERIFIED_SENDER' }));
    await post(event('EMAIL_HELD', { from: 'drugi@nepoznat.ba', reason: 'UNVERIFIED_SENDER' }));
    await new Promise((r) => setTimeout(r, 200));
    const n = await sys((tx) => tx.execute(sql`SELECT count(*)::int AS n FROM notification WHERE firm_id = ${firm} AND type = 'email_held' AND channel = 'IN_APP'`));
    expect((n.rows[0] as { n: number }).n).toBe(1);
    for (const m of await listAll()) if (m.status === 'HELD') await owner.call('POST', `/firm/email-messages/${m.id}/decline`);
  });
});

describe('held mail from an unknown sender', () => {
  it('is held, creates nothing, then approve once imports it and does not add a sender', async () => {
    await arrive('ana@primjernet.ba');
    const [msg] = await byFrom('ana@primjernet.ba');
    expect(msg).toMatchObject({ status: 'HELD', reason: 'UNVERIFIED_SENDER' });
    const res = await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-once`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'IMPORTED' });
    expect(provider.decisions.at(-1)).toMatchObject({ decision: 'APPROVE' });
    expect((await owner.call('GET', '/firm/email-intake')).body.senders).toEqual([]);
    // Once: the next mail from the same address is held again.
    await arrive('ana@primjernet.ba');
    expect((await byFrom('ana@primjernet.ba')).map((m) => m.status).sort()).toEqual(['HELD', 'IMPORTED']);
    // A decided message cannot be decided again.
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`)).status).toBe(409);
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`)).status).toBe(409);
  });

  it('approve and add: the next mail from that sender imports without holding (AC-25.2)', async () => {
    await arrive('petar@banka.ba');
    const [msg] = await byFrom('petar@banka.ba');
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp1 });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('IMPORTED');
    const senders = (await owner.call('GET', '/firm/email-intake')).body.senders;
    expect(senders).toMatchObject([{ kind: 'EMAIL', value: 'petar@banka.ba', sp_id: sp1 }]);
    await arrive('petar@banka.ba');
    expect((await byFrom('petar@banka.ba')).map((m) => m.status)).toEqual(['IMPORTED', 'IMPORTED']);
  });

  it('approve and add a domain rule, refused for public mail domains', async () => {
    await arrive('x@gmail.com');
    const [pub] = await byFrom('x@gmail.com');
    const refused = await owner.call('POST', `/firm/email-messages/${pub!.id}/approve-and-add`, { kind: 'DOMAIN' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.field_errors.kind).toBe('email_intake.err_public_domain');
    expect((await byFrom('x@gmail.com'))[0]!.status).toBe('HELD');
    expect((await owner.call('POST', `/firm/email-messages/${pub!.id}/approve-and-add`, { kind: 'EMAIL' })).status).toBe(200);

    await arrive('a@primjernet.ba');
    const [msg] = await byFrom('a@primjernet.ba');
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'DOMAIN' })).status).toBe(200);
    await arrive('someone.else@primjernet.ba');
    expect((await byFrom('someone.else@primjernet.ba'))[0]!.status).toBe('IMPORTED');
  });

  it('an accountant binds a sender only to an assigned SP; a sender already listed is not added twice', async () => {
    await arrive('sara@klijent.ba');
    const [msg] = await byFrom('sara@klijent.ba');
    expect((await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp2 })).status).toBe(403);
    expect((await byFrom('sara@klijent.ba'))[0]!.status).toBe('HELD');
    expect((await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp1 })).status).toBe(200);
    await owner.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'dupla@klijent.ba' });
    await post(event('EMAIL_HELD', { from: 'dupla@klijent.ba', reason: 'NOT_PROVEN' }));
    const [dup] = await byFrom('dupla@klijent.ba');
    expect(dup).toMatchObject({ status: 'HELD', reason: 'NOT_PROVEN' });
    expect((await owner.call('POST', `/firm/email-messages/${dup!.id}/approve-and-add`, { kind: 'EMAIL' })).status).toBe(200);
    const rules = (await owner.call('GET', '/firm/email-intake')).body.senders.filter((s: { value: string }) => s.value === 'dupla@klijent.ba');
    expect(rules).toHaveLength(1);
  });

  it('decline keeps the message in the log as declined', async () => {
    await arrive('spam@reklame.ba');
    const [msg] = await byFrom('spam@reklame.ba');
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`);
    expect(res.body).toMatchObject({ status: 'DECLINED', reason: 'UNVERIFIED_SENDER' });
    // The files are kept for 7 days: the provider is not told yet.
    const days = (new Date(res.body.expires_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    expect(provider.decisions).not.toContainEqual({ vorxosMessageId: await vorxosIdOf(msg!.id), decision: 'DECLINE' });
    expect((await owner.call('GET', '/firm/email-intake')).body.senders.map((s: { value: string }) => s.value)).not.toContain('spam@reklame.ba');
    await arrive('spam@reklame.ba');
    expect((await byFrom('spam@reklame.ba')).map((m) => m.status).sort()).toEqual(['DECLINED', 'HELD']);
  });

  it('a declined message can still be approved while its files are kept', async () => {
    await arrive('predomislio@klijent2.ba');
    const [msg] = await byFrom('predomislio@klijent2.ba');
    await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`);
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`)).status).toBe(409);
    const res = await acc.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL', sp_id: sp1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'IMPORTED', expires_at: null });
    expect(provider.decisions.at(-1)).toEqual({ vorxosMessageId: await vorxosIdOf(msg!.id), decision: 'APPROVE' });
    // Approved mail is never purged.
    await service.purgeDeclined();
    expect(provider.decisions).not.toContainEqual({ vorxosMessageId: await vorxosIdOf(msg!.id), decision: 'DECLINE' });
  });

  it('deletes the files of declined mail when the time to undo is over, and retries a refused deletion', async () => {
    await arrive('istek@klijent2.ba');
    const [msg] = await byFrom('istek@klijent2.ba');
    const vorxosId = await vorxosIdOf(msg!.id);
    await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`);
    expect(await service.purgeDeclined()).toBe(0);
    await sys((tx) => tx.execute(sql`UPDATE email_message SET expires_at = now() - interval '1 minute' WHERE id = ${msg!.id}`));
    // Too late to approve, even before the deletion ran.
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`)).status).toBe(409);
    provider.failDecisionWith = 'provider down';
    expect(await service.purgeDeclined()).toBe(0);
    provider.failDecisionWith = null;
    expect((await byFrom('istek@klijent2.ba'))[0]!.expires_at).not.toBeNull();
    expect(await service.purgeDeclined()).toBe(1);
    expect(provider.decisions.filter((d) => d.vorxosMessageId === vorxosId)).toEqual([{ vorxosMessageId: vorxosId, decision: 'DECLINE' }]);
    expect((await byFrom('istek@klijent2.ba'))[0]).toMatchObject({ status: 'DECLINED', expires_at: null });
    expect(await service.purgeDeclined()).toBe(0);
  });

  it('never keeps declined files past the day held mail expires, and follows what the provider does meanwhile', async () => {
    const soon = event('EMAIL_HELD', { from: 'stari@klijent2.ba', reason: 'UNVERIFIED_SENDER' });
    soon.message.received_at = new Date(Date.now() - 28 * 86_400_000).toISOString();
    await post(soon);
    const [msg] = await byFrom('stari@klijent2.ba');
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/decline`);
    expect((new Date(res.body.expires_at).getTime() - Date.now()) / 86_400_000).toBeLessThan(2.1);
    // VorxOS dropped it: no undo any more, and the reason shown stays the original one.
    await post({ ...soon, type: 'EMAIL_DISCARDED', message: { ...soon.message, reason: 'EXPIRED' } });
    expect((await byFrom('stari@klijent2.ba'))[0]).toMatchObject({ status: 'DECLINED', reason: 'UNVERIFIED_SENDER', expires_at: null });
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`)).status).toBe(409);

    // Imported at VorxOS itself while declined here: its statements are read.
    const there = event('EMAIL_HELD', { from: 'tamo@klijent2.ba', reason: 'UNVERIFIED_SENDER' });
    await post(there);
    await owner.call('POST', `/firm/email-messages/${(await byFrom('tamo@klijent2.ba'))[0]!.id}/decline`);
    await post({ ...there, type: 'EMAIL_IMPORTED', job_id: 'job-tamo' });
    expect(await messageRow(there.message.id)).toMatchObject({ status: 'IMPORTED', vorxos_job_id: 'job-tamo', import_state: 'PROCESSING' });
    await sys((tx) => tx.execute(sql`UPDATE email_message SET import_state = 'NO_STATEMENT' WHERE vorxos_message_id = ${there.message.id}`));
  });

  it('decline and block: future mail is declined without being held', async () => {
    await arrive('loser@prevara.ba');
    const [msg] = await byFrom('loser@prevara.ba');
    // Final: the files go at once.
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/decline-and-block`)).body).toMatchObject({ status: 'DECLINED', expires_at: null });
    expect(provider.decisions.at(-1)).toEqual({ vorxosMessageId: await vorxosIdOf(msg!.id), decision: 'DECLINE' });
    expect((await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`)).status).toBe(409);
    expect((await owner.call('GET', '/firm/email-intake')).body.senders).toContainEqual(expect.objectContaining({ kind: 'BLOCK', value: 'loser@prevara.ba' }));
    await arrive('loser@prevara.ba');
    const all = await byFrom('loser@prevara.ba');
    expect(all.map((m) => m.status)).toEqual(['DECLINED', 'DECLINED']);
    expect(all.map((m) => m.reason).sort()).toEqual(['BLOCKED', 'UNVERIFIED_SENDER']);
  });

  it('keeps the message held when the provider refuses the decision', async () => {
    await arrive('kasni@kasni.ba');
    const [msg] = await byFrom('kasni@kasni.ba');
    provider.failDecisionWith = 'provider down';
    const res = await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-and-add`, { kind: 'EMAIL' });
    provider.failDecisionWith = null;
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await byFrom('kasni@kasni.ba'))[0]!.status).toBe('HELD');
    expect((await owner.call('GET', '/firm/email-intake')).body.senders.map((s: { value: string }) => s.value)).not.toContain('kasni@kasni.ba');
  });

  it('lets the provider settle a held message and never moves a decided one back', async () => {
    const ev = event('EMAIL_HELD', { from: 'obrada@banka.ba', reason: 'UNVERIFIED_SENDER' });
    await post(ev);
    await post({ ...ev, type: 'EMAIL_REJECTED', message: { ...ev.message, reason: 'VIRUS' } });
    expect((await byFrom('obrada@banka.ba'))[0]).toMatchObject({ status: 'REJECTED', reason: 'VIRUS' });
    await post(ev);
    expect((await byFrom('obrada@banka.ba'))[0]!.status).toBe('REJECTED');
  });

  it('filters the list, and the waiting count follows', async () => {
    const held = await listAll(owner, { and: [{ status: { in: ['HELD'] } }] });
    expect(held.every((m) => m.status === 'HELD')).toBe(true);
    expect((await owner.call('GET', '/firm/email-messages/waiting')).body.held).toBe(held.length);
  });
});

describe('VorxOS events and emailed statements (tech 12.3)', () => {
  it('reads VorxOS\'s own envelope and finds the firm by inbox id', async () => {
    const res = await post(real('EMAIL_HELD', { inboxId: await inboxIdOf(firm), from: 'Nova@Klijent.ba', reason: 'UNVERIFIED_SENDER' }));
    expect(res.json()).toMatchObject({ status: 'applied' });
    expect((await byFrom('nova@klijent.ba'))[0]).toMatchObject({ status: 'HELD', reason: 'UNVERIFIED_SENDER' });
    expect((await post(real('EMAIL_HELD', { inboxId: 'not-ours', from: 'x@y.ba' }))).json()).toMatchObject({ status: 'unknown_inbox' });
  });

  it('imports an emailed statement for the SP that owns the account', async () => {
    await sys((tx) => tx.execute(sql`INSERT INTO bank_account (id, firm_id, sp_id, kind, account_number, currency) VALUES (gen_random_uuid(), ${firm}, ${sp1}, 'DOMESTIC', ${ACCOUNT_1}, 'BAM')`));
    const parser = h.app.get(FakeDocumentParser);
    const importer = h.app.get(EmailStatementImporter);
    const ev = real('EMAIL_IMPORTED', { inboxId: await inboxIdOf(firm), from: 'izvodi@novabanka.ba', jobId: 'job-ok' });
    await post(ev);
    expect(await messageRow(ev.data.email_message.id)).toMatchObject({ status: 'IMPORTED', import_state: 'PROCESSING', vorxos_job_id: 'job-ok' });
    // Still running at VorxOS: nothing happens.
    expect(await importer.tick()).toBe(0);
    parser.emailJobs.set('job-ok', { status: 'DONE', statements: [statement('555-1000012345678', 'E-1')], otherDocuments: 1 });
    expect(await importer.tick()).toBe(1);
    const row = await messageRow(ev.data.email_message.id);
    expect(row).toMatchObject({ import_state: 'IMPORTED', import_note: { statements: 1, sp_names: ['SP Jedan'], other_documents: 1 } });
    const uploads = (await sys((tx) => tx.execute(sql`SELECT sp_id, source, status, statement_count FROM statement_upload WHERE provider_job_id = 'job-ok'`))).rows;
    expect(uploads).toEqual([{ sp_id: sp1, source: 'EMAIL', status: 'COMPLETED', statement_count: 1 }]);
    const st = (await sys((tx) => tx.execute(sql`SELECT sp_id, line_count FROM statement WHERE statement_number = 'E-1'`))).rows;
    expect(st).toEqual([{ sp_id: sp1, line_count: 1 }]);
    // Read once: a second pass changes nothing.
    expect(await importer.tick()).toBe(0);
    const listed = (await listAll()).find((m) => m.id && m.from_address === 'izvodi@novabanka.ba') as unknown as { import_state: string };
    expect(listed.import_state).toBe('IMPORTED');
    // Deleted here: only that statement is deleted at VorxOS (the email had an invoice too), and it is not imported again.
    const id = (await sys((tx) => tx.execute(sql`SELECT id FROM statement WHERE statement_number = 'E-1'`))).rows[0]!['id'];
    expect((await owner.call('DELETE', `/sp/${sp1}/statements/${id}`)).status).toBe(200);
    expect(await h.app.get(StatementPurger).run()).toBe(1);
    expect(parser.deleted).toMatchObject([{ jobId: 'job-ok', which: [{ statement_number: 'E-1' }] }]);
    expect((await sys((tx) => tx.execute(sql`SELECT 1 FROM statement_upload WHERE provider_job_id = 'job-ok'`))).rows).toEqual([]);
    expect(await importer.tick()).toBe(0);
  });

  it('routes by the SP a sender is bound to, and leaves an unknown account unassigned', async () => {
    const parser = h.app.get(FakeDocumentParser);
    const importer = h.app.get(EmailStatementImporter);
    await owner.call('POST', '/firm/email-senders', { kind: 'EMAIL', value: 'knjigovodja@dva.ba', sp_id: sp2 });
    const bound = real('EMAIL_IMPORTED', { inboxId: await inboxIdOf(firm), from: 'knjigovodja@dva.ba', jobId: 'job-bound' });
    const stray = real('EMAIL_IMPORTED', { inboxId: await inboxIdOf(firm), from: 'neko@banka.ba', jobId: 'job-stray' });
    const none = real('EMAIL_IMPORTED', { inboxId: await inboxIdOf(firm), from: 'fakture@dobavljac.ba', jobId: 'job-none' });
    for (const e of [bound, stray, none]) await post(e);
    parser.emailJobs.set('job-bound', { status: 'DONE', statements: [statement('5559999999999999', 'E-2')], otherDocuments: 0 });
    parser.emailJobs.set('job-stray', { status: 'DONE', statements: [statement('5558888888888888', 'E-3')], otherDocuments: 0 });
    parser.emailJobs.set('job-none', { status: 'DONE', statements: [], otherDocuments: 2 });
    expect(await importer.tick()).toBe(3);
    expect(await messageRow(bound.data.email_message.id)).toMatchObject({ import_state: 'IMPORTED', import_note: { sp_names: ['SP Dva'] } });
    expect(await messageRow(stray.data.email_message.id)).toMatchObject({ import_state: 'UNASSIGNED', import_note: { statements: 0, unmatched_accounts: ['5558888888888888'] } });
    expect(await messageRow(none.data.email_message.id)).toMatchObject({ import_state: 'NO_STATEMENT', import_note: { other_documents: 2 } });
  });

  it('reads again what an older reader gave up on, and an unassigned statement once its account belongs to an SP', async () => {
    const importer = h.app.get(EmailStatementImporter);
    const parser = h.app.get(FakeDocumentParser, { strict: false });
    const inboxId = await inboxIdOf(firm);
    const wrong = real('EMAIL_IMPORTED', { inboxId, from: 'staro@banka.ba', jobId: 'job-old' });
    const waits = real('EMAIL_IMPORTED', { inboxId, from: 'ceka@banka.ba', jobId: 'job-waits' });
    const locked = real('EMAIL_IMPORTED', { inboxId, from: 'lozinka@banka.ba', jobId: 'job-locked' });
    for (const e of [wrong, waits, locked]) await post(e);
    await sys((tx) => tx.execute(sql`UPDATE email_message SET import_state = 'NO_STATEMENT', import_note = '{"other_documents":0}'::jsonb WHERE vorxos_message_id = ${wrong.data.email_message.id}`));
    parser.emailJobs.set('job-old', { status: 'DONE', statements: [statement('555-1000012345678', 'E-OLD')], otherDocuments: 0 });
    parser.emailJobs.set('job-waits', { status: 'DONE', statements: [{ ...statement('5557777777777777', 'E-WAITS'), iban: 'BA395557777777777777' }], otherDocuments: 0, failedDocuments: 1 });
    parser.emailJobs.set('job-locked', { status: 'FAILED', reason: 'PASSWORD_PROTECTED' });
    await importer.tick();
    const state = async (e: typeof wrong) => (await messageRow(e.data.email_message.id));
    expect(await state(waits)).toMatchObject({ import_state: 'UNASSIGNED', import_note: { unmatched_accounts: ['BA395557777777777777'], failed_documents: 1 } });
    expect(await state(locked)).toMatchObject({ import_state: 'FAILED', import_note: { reason: 'PASSWORD_PROTECTED' } });

    await importer.requeue();
    expect((await state(wrong)).import_state).toBe('PROCESSING');
    expect((await state(waits)).import_state).toBe('UNASSIGNED'); // nobody has the account yet
    expect((await state(locked)).import_state).toBe('FAILED'); // this reader already said so

    await sys((tx) => tx.execute(sql`INSERT INTO bank_account (id, firm_id, sp_id, kind, account_number, currency) VALUES (${newId()}, ${firm}, ${sp2}, 'DOMESTIC', '5557777777777777', 'BAM')`));
    await importer.requeue();
    await importer.tick();
    expect(await state(wrong)).toMatchObject({ import_state: 'IMPORTED', import_note: { sp_names: ['SP Jedan'] } });
    expect(await state(waits)).toMatchObject({ import_state: 'IMPORTED', import_note: { sp_names: ['SP Dva'] } });
    expect(await importer.requeue()).toBe(0); // nothing is read twice
  });

  it("understands VorxOS's own reasons", async () => {
    const inboxId = await inboxIdOf(firm);
    const cases = { SENDER_NOT_APPROVED: 'UNVERIFIED_SENDER', SENDER_NOT_PROVEN: 'NOT_PROVEN', NO_READABLE_FILES: 'NO_READABLE_FILES', SOMETHING_NEW: 'OTHER' };
    for (const [reason, ours] of Object.entries(cases)) {
      const e = real('EMAIL_REJECTED', { inboxId, from: 'razlog@firma.ba', reason });
      await post(e);
      expect((await messageRow(e.data.email_message.id)).reason).toBe(ours);
    }
  });

  it('remembers the job of mail a person approved, and declines held mail from a blocked domain itself', async () => {
    const inboxId = await inboxIdOf(firm);
    const held = real('EMAIL_HELD', { inboxId, from: 'odobri@firma.ba', reason: 'UNVERIFIED_SENDER' });
    await post(held);
    const [msg] = await byFrom('odobri@firma.ba');
    await owner.call('POST', `/firm/email-messages/${msg!.id}/approve-once`);
    await post(real('EMAIL_IMPORTED', { inboxId, id: held.data.email_message.id, from: 'odobri@firma.ba', jobId: 'job-approved' }));
    expect(await messageRow(held.data.email_message.id)).toMatchObject({ status: 'IMPORTED', vorxos_job_id: 'job-approved', import_state: 'PROCESSING' });

    await owner.call('POST', '/firm/email-senders', { kind: 'BLOCK', value: 'spam.ba' });
    const spam = real('EMAIL_HELD', { inboxId, from: 'ponuda@spam.ba', reason: 'UNVERIFIED_SENDER' });
    await post(spam);
    expect(await messageRow(spam.data.email_message.id)).toMatchObject({ status: 'DECLINED', reason: 'BLOCKED' });
    expect(provider.decisions).toContainEqual({ vorxosMessageId: spam.data.email_message.id, decision: 'DECLINE' });
  });
});

describe('who may see and decide', () => {
  it('keeps other firms and SP users out', async () => {
    await post(event('EMAIL_HELD', { from: 'tuđi@pošta.ba', reason: 'UNVERIFIED_SENDER', inbox: otherAddress }));
    const mine = await listAll(owner);
    expect(mine.map((m) => m.from_address)).not.toContain('tuđi@pošta.ba');
    const theirs = await listAll(other);
    expect(theirs.map((m) => m.from_address)).toContain('tuđi@pošta.ba');
    const foreign = theirs.find((m) => m.from_address === 'tuđi@pošta.ba')!;
    expect((await owner.call('POST', `/firm/email-messages/${foreign.id}/approve-once`)).status).toBe(404);
    expect((await spUser.call('POST', '/firm/email-messages/query', { first: 10 })).status).toBe(403);
    expect((await spUser.call('GET', '/firm/email-messages/waiting')).status).toBe(403);
    expect((await spUser.call('POST', `/firm/email-messages/${foreign.id}/approve-once`)).status).toBe(403);
  });

  it('audits every decision', async () => {
    const rows = (await sys((tx) => tx.execute(sql`SELECT action, count(*)::int AS n FROM audit_event WHERE firm_id = ${firm} AND action LIKE 'email_message.%' GROUP BY action`))).rows as { action: string; n: number }[];
    const n = Object.fromEntries(rows.map((r) => [r.action, r.n]));
    expect(n['email_message.approved']).toBeGreaterThanOrEqual(5);
    expect(n['email_message.declined']).toBeGreaterThanOrEqual(3);
  });
});
