import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import type { ChargeResult, PaymentProvider } from './billing.ports';

/** No real charges. `failNext` lets a test simulate a declined card; the webhook secret comes from `BILLING_WEBHOOK_SECRET`. */
@Injectable()
export class StubPaymentProvider implements PaymentProvider {
  readonly name = 'stub';
  failNext = false;
  readonly charges: { firmId: string; amount: string; description: string }[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  async charge(input: { firmId: string; amount: string; currency: 'BAM'; description: string }): Promise<ChargeResult> {
    if (this.failNext) {
      this.failNext = false;
      return { ok: false, reason: 'card_declined' };
    }
    this.charges.push({ firmId: input.firmId, amount: input.amount, description: input.description });
    return { ok: true, ref: `stub_${this.charges.length}` };
  }

  verifyWebhook(headers: Headers): boolean {
    const secret = this.env.BILLING_WEBHOOK_SECRET;
    return !!secret && headers.get('x-billing-signature') === secret;
  }
}
