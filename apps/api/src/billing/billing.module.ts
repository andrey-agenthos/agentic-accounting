import { Global, Module } from '@nestjs/common';
import { BillingOperations } from './billing.operations';
import { PAYMENT_PROVIDER } from './billing.ports';
import { BillingService } from './billing.service';
import { StubPaymentProvider } from './stub-payment-provider';

/** Subscription and billing. The payment provider is bound to the stub; a Stripe adapter replaces it by binding the token. */
@Global()
@Module({
  providers: [
    BillingService, BillingOperations, StubPaymentProvider,
    { provide: PAYMENT_PROVIDER, useExisting: StubPaymentProvider },
  ],
  exports: [BillingService, StubPaymentProvider],
})
export class BillingModule {}
