import type { DuplicatePair, StatementDuplicates } from '../ports';

/** No network and no duplicates, unless a test adds pairs. `unreachable`: the provider does not answer. */
export class FakeStatementDuplicates implements StatementDuplicates {
  pairs: DuplicatePair[] = [];
  readonly dismissed: string[] = [];
  asked = 0;
  unreachable = false;

  async openPairs(): Promise<DuplicatePair[]> {
    this.asked++;
    if (this.unreachable) throw new Error('fake provider unreachable');
    return this.pairs;
  }
  async dismiss(pairId: string): Promise<void> {
    if (this.unreachable) throw new Error('fake provider unreachable');
    this.dismissed.push(pairId);
    this.pairs = this.pairs.filter((p) => p.id !== pairId);
  }
}
