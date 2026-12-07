import { Module } from '@nestjs/common';
import { CustomersOperations } from './operations/customers.operations';
import { CustomersRepository } from './repository/customers.repository';
import { CustomersService } from './service/customers.service';

@Module({ providers: [CustomersRepository, CustomersService, CustomersOperations] })
export class CustomersModule {}
