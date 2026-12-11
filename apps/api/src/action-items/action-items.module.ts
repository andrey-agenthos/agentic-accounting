import { Module } from '@nestjs/common';
import { EmailIntakeModule } from '../email-intake/email-intake.module';
import { StatementsModule } from '../statements/statements.module';
import { ObligationsModule } from '../obligations/obligations.module';
import { ActionItemsOperations } from './action-items.operations';
import { ActionItemsService } from './action-items.service';

/** "Čeka vas": the read model over every source of open work (business 6.3, tech 13). */
@Module({ imports: [StatementsModule, EmailIntakeModule, ObligationsModule], providers: [ActionItemsService, ActionItemsOperations] })
export class ActionItemsModule {}
