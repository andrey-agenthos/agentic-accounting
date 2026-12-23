import type { DuplicatePair, StatementDuplicates } from '../../ports';
import { VorxosHttpError, type VorxosClient } from './client';
import { toDuplicatePairs } from './contract';

/** VorxOS's duplicate detection behind the `StatementDuplicates` port (business 11.5). */
export class VorxosDuplicates implements StatementDuplicates {
  constructor(private readonly client: VorxosClient) {}

  async openPairs(): Promise<DuplicatePair[]> {
    return toDuplicatePairs(await this.client.json('GET', '/v1/statement-duplicates?status=open'));
  }

  async dismiss(pairId: string): Promise<void> {
    try {
      await this.client.json('POST', `/v1/statement-duplicates/${encodeURIComponent(pairId)}/dismiss`);
    } catch (e) {
      // Gone with one of its statements: nothing is left to settle.
      if (!(e instanceof VorxosHttpError && e.status === 404)) throw e;
    }
  }
}
