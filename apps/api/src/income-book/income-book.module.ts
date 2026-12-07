import { Module } from '@nestjs/common';
import { IncomeBookOperations } from './operations/income-book.operations';
import { IncomeBookRepository } from './repository/income-book.repository';
import { IncomeBookService } from './service/income-book.service';

/** Exports the service: invoices ("add to book") and matching (entries from bank lines) call it directly. */
@Module({ providers: [IncomeBookRepository, IncomeBookService, IncomeBookOperations], exports: [IncomeBookService] })
export class IncomeBookModule {}
