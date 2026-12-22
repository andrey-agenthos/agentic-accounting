import { Module } from '@nestjs/common';
import { MatchingModule } from '../matching/matching.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TaxesModule } from '../taxes/taxes.module';
import { StatementBackfill } from './statement-backfill';
import { StatementsModule } from './statements.module';

/** The operator's pass over existing statements (`statements:backfill`); no endpoint and no job reaches it. */
@Module({ imports: [StatementsModule, MatchingModule, TaxesModule, NotificationsModule], providers: [StatementBackfill] })
export class StatementBackfillModule {}
