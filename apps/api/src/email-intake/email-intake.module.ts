import { Module } from '@nestjs/common';
import { EmailIntakeOperations } from './email-intake.operations';
import { EmailIntakeRepository } from './email-intake.repository';
import { EmailIntakeService } from './email-intake.service';
import { EmailMessagesOperations } from './email-messages.operations';
import { EmailMessagesService } from './email-messages.service';
import { EmailWebhookRoute } from './email-webhook.route';
import { EMAIL_INTAKE_PROVIDER, FakeEmailIntakeProvider } from './ports';

/** Email import (business 25, tech 12): the firm address, verified senders, the owner's switches and the mail held for approval. The provider is a fake until VorxOS R25 exists. */
@Module({
  providers: [
    EmailIntakeRepository, EmailIntakeService, EmailIntakeOperations, EmailMessagesService, EmailMessagesOperations, EmailWebhookRoute,
    { provide: EMAIL_INTAKE_PROVIDER, useClass: FakeEmailIntakeProvider },
    { provide: FakeEmailIntakeProvider, useExisting: EMAIL_INTAKE_PROVIDER },
  ],
  exports: [EmailMessagesService, EmailIntakeService],
})
export class EmailIntakeModule {}
