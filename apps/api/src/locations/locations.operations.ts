import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { locationsList, municipalitiesList } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { LocationsRepository } from './locations.repository';

@Injectable()
export class LocationsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(LocationsRepository) private readonly repo: LocationsRepository,
  ) {}

  onModuleInit(): void {
    this.registry.user(locationsList, (ctx) => ctx.db.runAsUser(ctx.user.id, (tx) => this.repo.locations(tx)));
    this.registry.user(municipalitiesList, (ctx) => ctx.db.runAsUser(ctx.user.id, (tx) => this.repo.municipalities(tx)));
  }
}
