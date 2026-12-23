import { Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './env';
import type { EmailTransport } from './platform/email';
import { InvitationsModule } from './invitations/invitations.module';
import { SpsModule } from './sps/sps.module';
import { LocationsModule } from './locations/locations.module';
import { TeamModule } from './team/team.module';
import { CustomersModule } from './customers/customers.module';
import { InvoicesModule } from './invoices/invoices.module';
import { StatementsModule } from './statements/statements.module';
import { StatementBackfillModule } from './statements/statement-backfill.module';
import { MatchingModule } from './matching/matching.module';
import { IncomeBookModule } from './income-book/income-book.module';
import { PdvModule } from './pdv/pdv.module';
import { BooksModule } from './books/books.module';
import { ExpensesModule } from './expenses/expenses.module';
import { TaxesModule } from './taxes/taxes.module';
import { DocumentsModule } from './documents/documents.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ObligationsModule } from './obligations/obligations.module';
import { McpModule } from './mcp/mcp.module';
import { OAuthModule } from './oauth/oauth.module';
import { PlatformModule } from './platform/platform.module';
import { SecurityModule } from './security/security.module';
import type { SecurityServices } from './security/security';
import { ConfigModule } from './config/config.module';
import { SettingsModule } from './settings/settings.module';
import { BillingModule } from './billing/billing.module';
import type { StripeClientLike } from './billing/stripe-billing';
import { LifecycleModule } from './lifecycle/lifecycle.module';
import { CalculatorsModule } from './calculators/calculators.module';
import { EmailIntakeModule } from './email-intake/email-intake.module';
import { EmailWebhookModule } from './email/email-webhook.module';
import { RegistrationModule } from './registration/registration.module';
import { AccessRequestsModule } from './access-requests/access-requests.module';
import { ActionItemsModule } from './action-items/action-items.module';

@Module({})
export class AppModule {
  static forRoot(env: Env, overrides: { email?: EmailTransport; security: SecurityServices; stripeClient?: StripeClientLike }): DynamicModule {
    return { module: AppModule, imports: [
        PlatformModule.forRoot(env, overrides), SecurityModule.forRoot(overrides.security), ConfigModule, CustomersModule, InvoicesModule, StatementsModule, StatementBackfillModule, MatchingModule, IncomeBookModule, ExpensesModule, TaxesModule, PdvModule, BooksModule,
        DocumentsModule, NotificationsModule, ObligationsModule, InvitationsModule, SpsModule, LocationsModule, TeamModule, OAuthModule, McpModule,
        SettingsModule, BillingModule, LifecycleModule, CalculatorsModule, EmailWebhookModule, EmailIntakeModule, AccessRequestsModule, RegistrationModule, ActionItemsModule,
        SettingsModule, BillingModule.forRoot({ stripeClient: overrides.stripeClient }), LifecycleModule, CalculatorsModule,
      ] };
  }
}
