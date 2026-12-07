import { Module } from '@nestjs/common';
import { OverLimitModule } from '../over-limit/over-limit.module';
import { IncomeBookOperations } from './operations/income-book.operations';
import { IncomeBookRepository } from './repository/income-book.repository';
import { IncomeBookService } from './service/income-book.service';

/** Exports the service: invoices ("add to book") and matching (entries from bank lines) call it directly. */
@Module({ imports: [OverLimitModule], providers: [IncomeBookRepository, IncomeBookService, IncomeBookOperations], exports: [IncomeBookService] })
export class IncomeBookModule {}
