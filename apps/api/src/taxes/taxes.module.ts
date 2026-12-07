import { Module } from '@nestjs/common';
import { TaxClock } from './config/clock';
import { RsConfig } from './config/rs-config';
import { OfficialLayoutForms } from './forms/official/official-layout';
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
    // The official layouts are the default; FORMS_LAYOUT=own selects our own PDF layout (the XML is the same).
    { provide: OFFICIAL_FORMS, useFactory: () => (process.env['FORMS_LAYOUT'] === 'own' ? new OwnLayoutForms() : new OfficialLayoutForms()) },
  ],
  exports: [TaxesService, FormsService, RsConfig],
})
export class TaxesModule {}
