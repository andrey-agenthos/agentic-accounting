import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Tx } from '@sp/db';
import { monthEnd, previousMonth } from '../obligations/months';
import { ObligationsService } from '../obligations/obligations.service';
import type { SpActivation } from './ports';

/**
 * Business 8.6: a newly activated entrepreneur gets the working month's obligations at once, so the overview does not
 * read "nothing to pay" until the next job. A calculation that cannot run creates nothing and leaves the activation alone.
 */
@Injectable()
export class ObligationsOnActivation implements SpActivation {
  private readonly log = new Logger('SpActivation');

  constructor(@Inject(ObligationsService) private readonly obligations: ObligationsService) {}

  async afterActivated(tx: Tx, i: { firmId: string; actorId: string; spId: string; registrationDate: string | null }): Promise<void> {
    const month = previousMonth();
    if (!i.registrationDate || i.registrationDate > monthEnd(month)) return;
    try {
      // A savepoint: a failure inside the calculation rolls back its own rows and leaves the activation's transaction usable.
      await tx.transaction((inner) => this.obligations.generate(inner as unknown as Tx, { firmId: i.firmId, actorId: i.actorId }, month, [i.spId]));
    } catch (err) {
      this.log.warn(`obligations for ${i.spId} ${month} not calculated on activation: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
