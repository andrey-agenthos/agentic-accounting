import { Module } from '@nestjs/common';
import { BooksOperations } from './books.operations';
import { BooksService } from './books.service';

/** The books of a bigger SP besides the income book (business 26.6-26.8). */
@Module({ providers: [BooksService, BooksOperations] })
export class BooksModule {}
