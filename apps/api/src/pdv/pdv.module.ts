import { Module } from '@nestjs/common';
import { PdvOperations } from './pdv.operations';
import { PdvRepository } from './pdv.repository';
import { PdvService } from './pdv.service';

/** PDV (business 26.5). Exports the service: the monthly obligations run reads the PDV owed from it. */
@Module({ providers: [PdvRepository, PdvService, PdvOperations], exports: [PdvService] })
export class PdvModule {}
