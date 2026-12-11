import { Module } from '@nestjs/common';
import { LocationsOperations } from './locations.operations';
import { LocationsRepository } from './locations.repository';

@Module({ providers: [LocationsRepository, LocationsOperations], exports: [LocationsRepository] })
export class LocationsModule {}
