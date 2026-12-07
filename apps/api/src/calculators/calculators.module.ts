import { Module } from '@nestjs/common';
import { CalculatorsOperations } from './calculators.operations';
import { CalculatorsService } from './calculators.service';

@Module({ providers: [CalculatorsService, CalculatorsOperations], exports: [CalculatorsService] })
export class CalculatorsModule {}
