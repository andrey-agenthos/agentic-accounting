import { Module } from '@nestjs/common';
import { InvoicesOperations } from './operations/invoices.operations';
import { InvoicesRepository } from './repository/invoices.repository';
import { InvoicesService } from './service/invoices.service';

@Module({ providers: [InvoicesRepository, InvoicesService, InvoicesOperations] })
export class InvoicesModule {}
