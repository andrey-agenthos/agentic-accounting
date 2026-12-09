import { Module } from '@nestjs/common';
import { EmailIntakeOperations } from './email-intake.operations';
import { EmailIntakeRepository } from './email-intake.repository';
import { EmailIntakeService } from './email-intake.service';
import { EMAIL_INTAKE_PROVIDER, FakeEmailIntakeProvider } from './ports';

/** Email import setup (business 25, tech 12): the firm address, verified senders and the owner's switches. The provider is a fake until VorxOS R25 exists. */
@Module({
  providers: [
    EmailIntakeRepository, EmailIntakeService, EmailIntakeOperations,
    { provide: EMAIL_INTAKE_PROVIDER, useClass: FakeEmailIntakeProvider },
    { provide: FakeEmailIntakeProvider, useExisting: EMAIL_INTAKE_PROVIDER },
  ],
})
export class EmailIntakeModule {}
