import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { firmClose, firmExportsLink, firmExportsList, firmExportsRequest, spExportsLink, spExportsList, spExportsRequest, spsEnd } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { LifecycleService } from './lifecycle.service';

@Injectable()
export class LifecycleOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(LifecycleService) private readonly service: LifecycleService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(spExportsRequest, (ctx, { params }) => s.requestExport(ctx, 'SP', params.spId));
    r.scoped(spExportsList, (ctx, { params }) => s.listExports(ctx, params.spId));
    r.scoped(spExportsLink, (ctx, { params }) => s.exportLink(ctx, params.id, params.spId));
    r.scoped(firmExportsRequest, (ctx) => s.requestExport(ctx, 'FIRM', null));
    r.scoped(firmExportsList, (ctx) => s.listExports(ctx, null));
    r.scoped(firmExportsLink, (ctx, { params }) => s.exportLink(ctx, params.id, null));
    r.scoped(spsEnd, (ctx, { params, body }) => s.endSp(ctx, params.spId, body));
    r.scoped(firmClose, async (ctx, { body }) => {
      await s.closeFirm(ctx, body.confirm_name);
      return { ok: true as const };
    });
  }
}
