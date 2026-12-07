import { Module } from '@nestjs/common';
import { InvitationsOperations } from './invitations.operations';
import { InvitationsService } from './invitations.service';

@Module({ providers: [InvitationsService, InvitationsOperations], exports: [InvitationsService] })
export class InvitationsModule {}
