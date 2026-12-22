import { createHash } from 'node:crypto';
import type { FailureReason } from '@sp/contracts';
import { addMoney } from '@sp/domain';
import type { DocumentParser, EmailJob, ParsedLine, ParsedStatement, ParserJob, StatementKey } from '../ports';

/**
 * Fake VorxOS (no network). What it does with a file:
 * - `%FAKE-FAIL:<REASON>` in the bytes → the job fails with that reason (tests the failure path);
 * - `%FAKE-STATEMENTS` followed by a JSON array of statements → exactly those (tests control every value);
 * - anything else → a deterministic synthetic month derived from the content hash, with payers that match the
 *   development customers, so a demo upload shows matching at work.
 * `pollsBeforeDone` makes a job report PROCESSING that many times first (progress and queue behaviour).
 */
export class FakeDocumentParser implements DocumentParser {
  pollsBeforeDone = 0;
  readonly created: { jobId: string; fileName: string; idempotencyKey: string }[] = [];
  private readonly jobs = new Map<string, { result: ParserJob; polls: number }>();

  async createJob(input: { fileName: string; bytes: Uint8Array; idempotencyKey: string }): Promise<{ jobId: string }> {
    const text = Buffer.from(input.bytes).toString('utf8');
    const hash = createHash('sha256').update(input.bytes).digest('hex');
    const jobId = `fake-${hash.slice(0, 16)}-${this.created.length + 1}`;
    this.created.push({ jobId, fileName: input.fileName, idempotencyKey: input.idempotencyKey });
    this.jobs.set(jobId, { result: this.resolve(text, hash), polls: 0 });
    return { jobId };
  }

  async getJob(jobId: string): Promise<ParserJob> {
    const job = this.jobs.get(jobId);
    // A job this process never created (restart): fail it, the user re-uploads.
    if (!job) return { status: 'FAILED', reason: 'INTERNAL' };
    if (job.polls++ < this.pollsBeforeDone) return { status: 'PROCESSING' };
    return job.result;
  }

  /** Email jobs tests set up: `emailJobs.set(jobId, result)`. An unknown one is still running. */
  readonly emailJobs = new Map<string, EmailJob>();

  async getEmailJob(jobId: string): Promise<EmailJob> {
    return this.emailJobs.get(jobId) ?? { status: 'RUNNING' };
  }

  /** What was asked to be deleted, in order; `failDeletes` makes the provider unreachable for it. */
  readonly deleted: { jobId: string; which: 'ALL' | StatementKey[] }[] = [];
  failDeletes = false;

  async deleteStatements(jobId: string, which: 'ALL' | StatementKey[]): Promise<void> {
    if (this.failDeletes) throw new Error('fake provider unreachable');
    this.deleted.push({ jobId, which });
    if (which === 'ALL') this.jobs.delete(jobId);
  }

  private resolve(text: string, hash: string): ParserJob {
    const fail = /%FAKE-FAIL:([A-Z_]+)/.exec(text);
    if (fail) return { status: 'FAILED', reason: fail[1] as FailureReason };
    const marker = text.indexOf('%FAKE-STATEMENTS');
    if (marker >= 0) {
      const json = text.slice(marker + '%FAKE-STATEMENTS'.length).trim();
      return { status: 'COMPLETED', statements: JSON.parse(json) as ParsedStatement[] };
    }
    return { status: 'COMPLETED', statements: [synthetic(hash)] };
  }
}

const PAYERS = ['Drina Trade d.o.o.', 'Vrbas Inženjering d.o.o.', 'Krajina Grafika d.o.o.', 'Sava Logistika d.o.o.', 'Una Soft d.o.o.', 'Planinka Hotel d.o.o.'];
const OUTFLOWS: [string, string, number][] = [
  ['Poreska uprava RS', 'Doprinosi za penzijsko i invalidsko osiguranje', 357.6],
  ['Mtel d.o.o.', 'Mjesečni račun za telefon', 45.9],
  ['Elektrokrajina a.d.', 'Račun za električnu energiju', 88.4],
  ['Hifa Petrol', 'Gorivo – kartica', 74.2],
];

/** Deterministic pseudo-random numbers from the content hash. */
function synthetic(hash: string): ParsedStatement {
  let n = 0;
  const next = (max: number) => parseInt(hash.slice((n++ * 4) % 60, ((n - 1) * 4) % 60 + 4), 16) % max;
  const month = 1 + next(12);
  const mm = String(month).padStart(2, '0');
  const last = new Date(Date.UTC(2026, month, 0)).getUTCDate();
  const opening = (2000 + next(8000)).toFixed(2);
  const lines: ParsedLine[] = [];
  let balance = opening;
  const push = (day: number, amount: string, description: string, counterparty: string, reference: string | null, extra: Partial<ParsedLine> = {}) => {
    balance = addMoney(balance, amount);
    lines.push({
      posted_at: `2026-${mm}-${String(day).padStart(2, '0')}`, amount, description, counterparty_name: counterparty,
      counterparty_account: null, reference, bank_reference: `B${hash.slice(0, 6)}${lines.length + 1}`, balance_after: balance, ...extra,
    });
  };
  for (let i = 0; i < 6; i++) {
    const payer = PAYERS[(next(PAYERS.length) + i) % PAYERS.length]!;
    push(1 + next(last), (300 + next(2200) + 0.0).toFixed(2), `Uplata po fakturi ${String(1 + next(60)).padStart(3, '0')}/2026`, payer, `${100000 + next(899999)}`);
  }
  push(1 + next(last), '3000.00', 'Uplata za usluge', 'NEPOZNATI PLATILAC d.o.o.', null);
  for (const [who, text, amount] of OUTFLOWS) push(1 + next(last), `-${amount.toFixed(2)}`, text, who, `${100000 + next(899999)}`);
  push(last, '-6.00', 'Naknada za vođenje računa', 'Naknada banke', null, { fee: '6.00' });
  lines.sort((a, b) => a.posted_at.localeCompare(b.posted_at));
  // Recompute the running balance in date order so the statement is internally consistent.
  let run = opening, totalIn = '0.00', totalOut = '0.00';
  for (const l of lines) {
    run = addMoney(run, l.amount);
    l.balance_after = run;
    if (l.amount.startsWith('-')) totalOut = addMoney(totalOut, l.amount.slice(1));
    else totalIn = addMoney(totalIn, l.amount);
  }
  return {
    bank_name: 'Nova banka a.d. Banja Luka', account_number: '555-000-0012345-67', iban: null,
    statement_number: `${month}/2026`, period_from: `2026-${mm}-01`, period_to: `2026-${mm}-${last}`, currency: 'BAM',
    opening_balance: opening, closing_balance: run, total_in: totalIn, total_out: totalOut, warnings: [], lines,
  };
}
