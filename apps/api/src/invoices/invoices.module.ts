import { Module } from '@nestjs/common';
import { IncomeBookModule } from '../income-book/income-book.module';
import { InvoicesOperations } from './operations/invoices.operations';
import { InvoicesRepository } from './repository/invoices.repository';
import { InvoiceDocumentsService } from './service/invoice-documents.service';
import { InvoiceMailService } from './service/invoice-mail.service';
import { InvoicesService } from './service/invoices.service';

@Module({ imports: [IncomeBookModule], providers: [InvoicesRepository, InvoicesService, InvoiceDocumentsService, InvoiceMailService, InvoicesOperations], exports: [InvoicesService] })
export class InvoicesModule {}
