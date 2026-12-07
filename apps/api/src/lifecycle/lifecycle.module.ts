import { Module } from '@nestjs/common';
import { SpsModule } from '../sps/sps.module';
import { StatementsModule } from '../statements/statements.module';
import { LifecycleOperations } from './lifecycle.operations';
import { LifecycleService } from './lifecycle.service';

/** Data download, ending an SP, closing a firm and the retention jobs (business 19.5, 19.6). */
@Module({ imports: [SpsModule, StatementsModule], providers: [LifecycleService, LifecycleOperations], exports: [LifecycleService] })
export class LifecycleModule {}
