import { Global, Module } from '@nestjs/common';
import { StatementsModule } from '../statements/statements.module';
import { DigestScheduler } from './digest.scheduler';
import { NotificationsOperations } from './notifications.operations';
import { NotificationsService } from './notifications.service';

/** Global so any slice (statements, documents, later obligations) emits notifications through the one engine. */
@Global()
@Module({ imports: [StatementsModule], providers: [NotificationsService, NotificationsOperations, DigestScheduler], exports: [NotificationsService] })
export class NotificationsModule {}
