import { Module } from '@nestjs/common';
import { TaxesModule } from '../taxes/taxes.module';
import { OverLimitService } from './over-limit.service';

/** Imported by the income book: every change to collected income re-evaluates the SP's status (business 22.2). */
@Module({ imports: [TaxesModule], providers: [OverLimitService], exports: [OverLimitService] })
export class OverLimitModule {}
