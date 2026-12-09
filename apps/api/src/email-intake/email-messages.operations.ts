import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  emailMessagesApproveAndAdd, emailMessagesApproveOnce, emailMessagesDecline, emailMessagesDeclineAndBlock, emailMessagesList, emailMessagesWaiting,
} from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { EmailMessagesService } from './email-messages.service';

@Injectable()
export class EmailMessagesOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(EmailMessagesService) private readonly service: EmailMessagesService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(emailMessagesList, (ctx, { body }) => s.list(ctx, body));
    r.scoped(emailMessagesWaiting, (ctx) => s.waiting(ctx));
    r.scoped(emailMessagesApproveOnce, (ctx, { params }) => s.approveOnce(ctx, params.id));
    r.scoped(emailMessagesApproveAndAdd, (ctx, { params, body }) => s.approveAndAdd(ctx, params.id, body));
    r.scoped(emailMessagesDecline, (ctx, { params }) => s.decline(ctx, params.id));
    r.scoped(emailMessagesDeclineAndBlock, (ctx, { params }) => s.declineAndBlock(ctx, params.id));
  }
}
