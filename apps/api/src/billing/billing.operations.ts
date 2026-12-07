import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { billingCancel, billingCheckout, billingGet, billingPortal, billingResume, billingSetPlan, billingWebhook } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { BillingService } from './billing.service';

@Injectable()
export class BillingOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(BillingService) private readonly service: BillingService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(billingGet, (ctx) => s.overview(ctx));
    r.scoped(billingSetPlan, (ctx, { body }) => s.setPlan(ctx, body));
    r.scoped(billingCancel, (ctx) => s.cancel(ctx));
    r.scoped(billingResume, (ctx) => s.resume(ctx));
    r.scoped(billingCheckout, (ctx, { body }) => s.checkout(ctx, body));
    r.scoped(billingPortal, (ctx) => s.portal(ctx));
    r.public(billingWebhook, async (ctx, { body }) => {
      await s.webhook(ctx, body);
      return { ok: true as const };
    });
  }
}
