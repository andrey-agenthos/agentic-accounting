import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { BillingOperations } from './billing.operations';
import { HOSTED_BILLING, PAYMENT_PROVIDER } from './billing.ports';
import { BillingService } from './billing.service';
import { StripeBilling, createStripeClient, type StripeClientLike } from './stripe-billing';
import { StripeEvents } from './stripe-events.service';
import { StripeWebhookRegistrar } from './stripe-webhook.registrar';
import { StubPaymentProvider } from './stub-payment-provider';

/**
 * Subscription and billing. `BILLING_DRIVER=stub` (default) binds the stub provider, which never moves money;
 * `stripe` binds the Stripe adapter (`stripeClient` lets tests inject a fake client, the real SDK is built from the key).
 */
@Global()
@Module({})
export class BillingModule {
  static forRoot(overrides: { stripeClient?: StripeClientLike } = {}): DynamicModule {
    const stripe = { provide: StripeBilling, inject: [ENV], useFactory: (env: Env) => (env.BILLING_DRIVER === 'stripe' ? new StripeBilling(overrides.stripeClient ?? createStripeClient(env), env) : null) };
    return {
      module: BillingModule,
      providers: [
        BillingService, BillingOperations, StubPaymentProvider, StripeEvents, StripeWebhookRegistrar, stripe,
        { provide: PAYMENT_PROVIDER, inject: [StubPaymentProvider, StripeBilling], useFactory: (s: StubPaymentProvider, b: StripeBilling | null) => b ?? s },
        { provide: HOSTED_BILLING, inject: [StripeBilling], useFactory: (b: StripeBilling | null) => b },
      ],
      exports: [BillingService, StubPaymentProvider],
    };
  }
}
