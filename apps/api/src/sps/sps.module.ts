import { Module } from '@nestjs/common';
import { InvitationsModule } from '../invitations/invitations.module';
import { SpsOperations } from './sps.operations';
import { SpsRepository } from './sps.repository';
import { SpsService } from './sps.service';

@Module({ imports: [InvitationsModule], providers: [SpsRepository, SpsService, SpsOperations], exports: [SpsService] })
export class SpsModule {}
