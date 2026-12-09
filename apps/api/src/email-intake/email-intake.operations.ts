import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { emailIntakeGet, emailIntakeReplaceAddress, emailIntakeUpdate, emailSendersAdd, emailSendersRemove } from '@sp/contracts';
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
    r.scoped(emailIntakeReplaceAddress, (ctx) => s.replaceAddress(ctx));
    r.scoped(emailSendersAdd, (ctx, { body }) => s.addSender(ctx, body));
    r.scoped(emailSendersRemove, (ctx, { params }) => s.removeSender(ctx, params.id));
  }
}
