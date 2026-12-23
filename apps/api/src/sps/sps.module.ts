import { Module } from '@nestjs/common';
import { InvitationsModule } from '../invitations/invitations.module';
import { LocationsModule } from '../locations/locations.module';
import { ObligationsModule } from '../obligations/obligations.module';
import { ObligationsOnActivation } from './adapters';
import { TaxesModule } from '../taxes/taxes.module';
import { SP_ACTIVATION } from './ports';
import { SpsOperations } from './sps.operations';
import { SpsRepository } from './sps.repository';
import { SpsService } from './sps.service';

@Module({ imports: [InvitationsModule, LocationsModule, ObligationsModule, TaxesModule],
  providers: [SpsRepository, SpsService, SpsOperations, { provide: SP_ACTIVATION, useClass: ObligationsOnActivation }], exports: [SpsService] })
export class SpsModule {}
