import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type Database, type Tx } from '@sp/db';
import { DATABASE } from '../platform/tokens';
import { EVENT_HUB, MATCHING_ENGINE, STATEMENT_DUPLICATES, type DuplicatePair, type EventHub, type MatchingEngine, type ProviderStatement, type StatementDuplicates } from './ports';
import { StatementBooking } from './statement-booking';
import { StatementsRepository, type LiveStatement } from './statements.repository';

type Due = { id: string; firmId: string; spId: string };
type Scope = { firmId: string; spId: string; requestId: string };
export type Settled = {
  booked: string[];
  /** Statements in an open pair, whatever their status. */
  open: ReadonlySet<string>;
  /** Pairs a person already decided to count both of; settled at the provider after the transaction. */
  dismiss: string[];
};

const REQUEST_ID = 'statement-duplicates';

/**
 * Stands between the import and the books (business 11.5): a statement is booked only after the provider was asked whether
 * it repeats another one of the same SP. The provider compares (we have no second detector); here its pairs are read,
 * tied to our statements, and what is clear is booked. The statement rows are the durable queue: if the provider cannot
 * answer, nothing is booked and the next pass asks again. The call is never made inside a transaction.
 */
@Injectable()
export class StatementDuplicateGuard {
  private readonly log = new Logger('StatementDuplicateGuard');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STATEMENT_DUPLICATES) private readonly source: StatementDuplicates,
    @Inject(StatementsRepository) private readonly repo: StatementsRepository,
    @Inject(StatementBooking) private readonly booking: StatementBooking,
    @Inject(MATCHING_ENGINE) private readonly engine: MatchingEngine,
    @Inject(EVENT_HUB) private readonly hub: EventHub,
  ) {}

  /** One pass over statements that wait for an answer: new ones at once, a failed question after a minute, an open pair every 15. */
  async run(): Promise<number> {
    const due = await this.db.runCrossFirm('statement duplicates: list statements to check before booking', async (tx) => (await tx.execute(sql`
      SELECT id, firm_id AS "firmId", sp_id AS "spId" FROM statement
      WHERE status = 'PARSED' AND duplicate_check IN ('PENDING','OPEN') AND (duplicate_checked_at IS NULL
        OR duplicate_checked_at < now() - CASE duplicate_check WHEN 'OPEN' THEN interval '15 minutes' ELSE interval '1 minute' END)
      ORDER BY created_at, id LIMIT 200`)).rows as Due[]);
    if (due.length === 0) return 0;

    const bySp = new Map<string, Due[]>();
    for (const d of due) bySp.set(d.spId, [...(bySp.get(d.spId) ?? []), d]);
    let pairs: DuplicatePair[];
    try {
      pairs = await this.source.openPairs();
    } catch (e) {
      this.log.warn(`${due.length} statement(s) wait: duplicates could not be checked: ${e instanceof Error ? e.message : String(e)}`);
      for (const list of bySp.values()) await this.scoped(list[0]!.firmId, (tx) => this.repo.postponeDuplicateCheck(tx, list.map((d) => d.id)));
      return 0;
    }
    let booked = 0;
    for (const [spId, list] of bySp) {
      const scope: Scope = { firmId: list[0]!.firmId, spId, requestId: REQUEST_ID };
      try {
        // Only statements that were here before the question was asked: a newer one may have pairs this answer does not know.
        const result = await this.scoped(scope.firmId, (tx) => this.settle(tx, scope, new Set(list.map((d) => d.id)), pairs));
        for (const d of list) {
          const status = result.booked.includes(d.id) ? 'BOOKED' : 'PARSED';
          this.hub.publish(scope, { type: status === 'BOOKED' ? 'statement.booked' : 'statement.checked', entity: 'statement', id: d.id, status });
        }
        booked += result.booked.length;
        await this.dismiss(result.dismiss);
      } catch (e) {
        this.log.error(`SP ${spId}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        await this.scoped(scope.firmId, (tx) => this.repo.postponeDuplicateCheck(tx, list.map((d) => d.id)));
      }
    }
    return booked;
  }

  /** The provider's open pairs, for a caller that settles in its own transaction (the pass over existing statements). */
  openPairs(): Promise<DuplicatePair[]> {
    return this.source.openPairs();
  }

  /**
   * Writes what the pairs mean for one SP and books the `asked` statements that are clear. A pair counts only when both
   * sides are live statements of this SP; anything else belongs to somebody else and is dropped without a trace.
   */
  async settle(tx: Tx, scope: Scope, asked: ReadonlySet<string>, pairs: readonly DuplicatePair[]): Promise<Settled> {
    const live = await this.repo.liveForDuplicates(tx, scope.spId);
    const openOf = new Map<string, Map<string, string>>();
    const dismiss: string[] = [];
    const add = (a: string, b: string, kind: string) => openOf.set(a, (openOf.get(a) ?? new Map<string, string>()).set(b, kind));
    for (const pair of pairs) {
      const [left, right] = pair.statements.map((s) => ownersOf(live, s)) as [LiveStatement[], LiveStatement[]];
      let decided = false;
      for (const a of left) for (const b of right) {
        if (a.id === b.id) continue;
        if (a.countedWith.includes(b.id) || b.countedWith.includes(a.id)) { decided = true; continue; }
        add(a.id, b.id, pair.kind);
        add(b.id, a.id, pair.kind);
      }
      if (decided) dismiss.push(pair.id);
    }
    const booked: string[] = [];
    for (const s of live) {
      if (s.status !== 'PARSED') continue;
      const open = [...(openOf.get(s.id) ?? [])].map(([statement_id, kind]) => ({ statement_id, kind }));
      // One that was not asked about learns only of a pair, never that it is clear.
      if (!asked.has(s.id) && open.length === 0) continue;
      await this.repo.setDuplicateCheck(tx, s.id, open.length > 0 ? 'OPEN' : 'CLEAR', open);
      if (open.length > 0) continue;
      // It was held next to a copy that had the same invoices and obligations: they may be free now.
      if (s.duplicateCheck === 'OPEN') await this.engine.match({ tx, firmId: scope.firmId, spId: scope.spId }, { statementId: s.id });
      if (await this.booking.bookIfReady({ tx, firmId: scope.firmId, requestId: scope.requestId }, scope.spId, s.id)) booked.push(s.id);
    }
    return { booked, open: new Set(openOf.keys()), dismiss };
  }

  /** Our decision already holds; the provider is told so its own list agrees. A failure is told again by a later pass. */
  async dismiss(pairIds: readonly string[]): Promise<void> {
    for (const id of pairIds) {
      await this.source.dismiss(id).catch((e: unknown) => this.log.warn(`a settled duplicate pair could not be dismissed at the provider: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  private scoped<T>(firmId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.runInScope({ firmId, actor: { type: 'system', id: null } }, fn);
  }
}

/**
 * Our statement(s) behind a provider document. Statements imported before the document id was kept are found by their job
 * and header; if the header was corrected since, every such statement of an uploaded file is taken, so a pair is never
 * missed. An email's job may hold other SPs' statements, so there the header must agree.
 */
function ownersOf(live: readonly LiveStatement[], s: ProviderStatement): LiveStatement[] {
  const exact = live.filter((x) => x.documentId === s.documentId);
  if (exact.length > 0) return exact;
  const ofJob = live.filter((x) => x.documentId === null && x.jobId === s.jobId);
  const same = ofJob.filter((x) => x.periodFrom === s.periodFrom && x.periodTo === s.periodTo && x.statementNumber === s.statementNumber && x.currency === s.currency);
  return same.length > 0 ? same : ofJob.filter((x) => x.source === 'UPLOAD');
}
