import { Module } from '@nestjs/common';
import { IncomeBookModule } from '../income-book/income-book.module';
import { InvoicesOperations } from './operations/invoices.operations';
import { InvoicesRepository } from './repository/invoices.repository';
import { InvoicesService } from './service/invoices.service';

@Module({ imports: [IncomeBookModule], providers: [InvoicesRepository, InvoicesService, InvoicesOperations], exports: [InvoicesService] })
export class InvoicesModule {}
