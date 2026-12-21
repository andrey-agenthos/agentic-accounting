import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { emailIntakeCheckAlias, emailIntakeGet, emailIntakeSetAlias, emailIntakeUpdate, emailSendersAdd, emailSendersRemove } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { EmailIntakeService } from './email-intake.service';

@Injectable()
export class EmailIntakeOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(EmailIntakeService) private readonly service: EmailIntakeService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(emailIntakeGet, (ctx) => s.get(ctx));
    r.scoped(emailIntakeUpdate, (ctx, { body }) => s.update(ctx, body));
    r.scoped(emailIntakeCheckAlias, (ctx, { body }) => s.checkAlias(ctx, body.alias));
    r.scoped(emailIntakeSetAlias, (ctx, { body }) => s.setAlias(ctx, body.alias));
    r.scoped(emailSendersAdd, (ctx, { body }) => s.addSender(ctx, body));
    r.scoped(emailSendersRemove, (ctx, { params }) => s.removeSender(ctx, params.id));
  }
}
