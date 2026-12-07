import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module';
import { StatementsModule } from '../statements/statements.module';
import { FakeOcrProvider, StubCreditBilling } from './adapters/fake-ocr';
import { CreditsService } from './credits.service';
import { DocumentsOperations } from './documents.operations';
import { DocumentProcessor } from './documents.processor';
import { DocumentsRepository } from './documents.repository';
import { DocumentsService } from './documents.service';
import { CREDIT_BILLING, OCR_PROVIDER } from './ports';

/**
 * Document upload, OCR and credits (business 09). Adapters bound here: the fake VorxOS OCR (no network, no credits) and
 * a billing stub that charges nothing; storage, the upload scanner and the event hub are the statements slice's. Each is
 * replaced by binding another class to its token.
 */
@Module({
  imports: [StatementsModule, InvoicesModule],
  providers: [
    DocumentsRepository, CreditsService, DocumentsService, DocumentProcessor, DocumentsOperations,
    { provide: OCR_PROVIDER, useClass: FakeOcrProvider },
    { provide: CREDIT_BILLING, useClass: StubCreditBilling },
    // The concrete fake is also provided by class so tests can reach it.
    { provide: FakeOcrProvider, useExisting: OCR_PROVIDER },
  ],
})
export class DocumentsModule {}
