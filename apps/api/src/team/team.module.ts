import { Module } from '@nestjs/common';
import { InvitationsModule } from '../invitations/invitations.module';
import { TeamOperations } from './team.operations';
import { TeamRepository } from './team.repository';
import { TeamService } from './team.service';

@Module({ imports: [InvitationsModule], providers: [TeamRepository, TeamService, TeamOperations] })
export class TeamModule {}
