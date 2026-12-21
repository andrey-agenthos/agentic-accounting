import { Module } from '@nestjs/common';
import type { Env } from '../env';
import { ENV } from '../platform/tokens';
import { VORXOS_CLIENT, type VorxosClient } from '../statements/adapters/vorxos/client';
import { StatementsModule } from '../statements/statements.module';
import { EmailIntakeOperations } from './email-intake.operations';
import { EmailIntakeRepository } from './email-intake.repository';
import { EmailIntakeService } from './email-intake.service';
import { EmailMessagesOperations } from './email-messages.operations';
import { EmailMessagesService } from './email-messages.service';
import { EmailStatementImporter } from './email-statement-importer';
import { EmailWebhookRoute } from './email-webhook.route';
import { EMAIL_INTAKE_PROVIDER, FakeEmailIntakeProvider, UnconfiguredEmailIntakeProvider } from './ports';
import { VorxosEmailIntakeProvider } from './vorxos-email-intake.provider';

/**
 * Email import (business 25, tech 12): the firm address, verified senders, the owner's switches, the mail held for approval and
 * the statements that came by email. The provider is VorxOS when the parser is (`PARSER_DRIVER=vorxos`, same client and key);
 * otherwise a fake in development and tests, and nothing at all in production.
 */
@Module({
  imports: [StatementsModule],
  providers: [
    EmailIntakeRepository, EmailIntakeService, EmailIntakeOperations, EmailMessagesService, EmailMessagesOperations, EmailWebhookRoute, EmailStatementImporter,
    {
      provide: EMAIL_INTAKE_PROVIDER, inject: [ENV, VORXOS_CLIENT],
      useFactory: (e: Env, client: VorxosClient | null) => client ? new VorxosEmailIntakeProvider(client) : e.NODE_ENV === 'production' ? new UnconfiguredEmailIntakeProvider() : new FakeEmailIntakeProvider(),
    },
    // Tests reach the fake by class to program it.
    { provide: FakeEmailIntakeProvider, useExisting: EMAIL_INTAKE_PROVIDER },
  ],
  exports: [EmailMessagesService, EmailIntakeService, EmailStatementImporter],
})
export class EmailIntakeModule {}
