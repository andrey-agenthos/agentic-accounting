import { Module } from '@nestjs/common';
import { ExpensesOperations } from './operations/expenses.operations';
import { ExpensesRepository } from './repository/expenses.repository';
import { CategoriesService } from './service/categories.service';
import { ExpensesService } from './service/expenses.service';

/** Exports the expense service: matching creates expenses from bank lines through it. */
@Module({ providers: [ExpensesRepository, ExpensesService, CategoriesService, ExpensesOperations], exports: [ExpensesService] })
export class ExpensesModule {}
