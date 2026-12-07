import { Module } from '@nestjs/common';
import { TaxClock } from './config/clock';
import { RsConfig } from './config/rs-config';
import { OwnLayoutForms } from './forms/own-layout';
import { OFFICIAL_FORMS } from './forms/ports';
import { TaxesOperations } from './operations/taxes.operations';
import { TaxesRepository } from './repository/taxes.repository';
import { FormsService } from './service/forms.service';
import { TaxesService } from './service/taxes.service';

/** Exports the services: the matching slice records bank payments through `TaxesService`, the overview reads from it. */
@Module({
  providers: [
    TaxesRepository, RsConfig, TaxClock, TaxesService, FormsService, TaxesOperations,
    { provide: OFFICIAL_FORMS, useClass: OwnLayoutForms },
  ],
  exports: [TaxesService, FormsService, RsConfig],
})
export class TaxesModule {}
