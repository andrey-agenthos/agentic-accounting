import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { calculatorsCalculate, calculatorsConfig, calculatorsSpContext } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { CalculatorsService } from './calculators.service';

@Injectable()
export class CalculatorsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(CalculatorsService) private readonly service: CalculatorsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    r.user(calculatorsConfig, async () => this.service.getConfig());
    r.user(calculatorsCalculate, async (_ctx, { body }) => this.service.calculate(body));
    r.scoped(calculatorsSpContext, (ctx, { params }) => this.service.spContext(ctx, params.spId));
  }
}
