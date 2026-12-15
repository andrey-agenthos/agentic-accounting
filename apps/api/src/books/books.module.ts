import { Module } from '@nestjs/common';
import { BooksOperations } from './books.operations';
import { BooksService } from './books.service';
import { IncomeBookModule } from '../income-book/income-book.module';
import { BookPdfService } from './pdf/book-pdf.service';

/** The books of a bigger SP besides the income book (business 26.6-26.8). */
@Module({ imports: [IncomeBookModule], providers: [BooksService, BookPdfService, BooksOperations] })
export class BooksModule {}
