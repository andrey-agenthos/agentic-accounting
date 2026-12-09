import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { actionItemsList, actionItemsSummary } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { ActionItemsService } from './action-items.service';

@Injectable()
export class ActionItemsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(ActionItemsService) private readonly service: ActionItemsService,
  ) {}

  onModuleInit(): void {
    this.registry.scoped(actionItemsSummary, (ctx) => this.service.summary(ctx));
    this.registry.scoped(actionItemsList, (ctx, { body }) => this.service.list(ctx, body));
  }
}
