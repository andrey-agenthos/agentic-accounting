import { Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './env';
import type { EmailTransport } from './platform/email';
import { InvitationsModule } from './invitations/invitations.module';
import { SpsModule } from './sps/sps.module';
import { TeamModule } from './team/team.module';
import { CustomersModule } from './customers/customers.module';
import { InvoicesModule } from './invoices/invoices.module';
import { StatementsModule } from './statements/statements.module';
import { MatchingModule } from './matching/matching.module';
import { IncomeBookModule } from './income-book/income-book.module';
import { ExpensesModule } from './expenses/expenses.module';
import { DocumentsModule } from './documents/documents.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ObligationsModule } from './obligations/obligations.module';
import { McpModule } from './mcp/mcp.module';
import { PlatformModule } from './platform/platform.module';

@Module({})
export class AppModule {
  static forRoot(env: Env, overrides: { email?: EmailTransport } = {}): DynamicModule {
    return { module: AppModule, imports: [PlatformModule.forRoot(env, overrides), CustomersModule, InvoicesModule, StatementsModule, MatchingModule, IncomeBookModule, ExpensesModule, DocumentsModule, NotificationsModule, ObligationsModule, InvitationsModule, SpsModule, TeamModule, McpModule] };
  }
}
