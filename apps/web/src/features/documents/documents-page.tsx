import type { DocumentKind } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Upload } from 'lucide-react';
import { listDocuments } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { documentsListDef } from './definition';
import { DocumentSheet } from './document-sheet';
import { useDocumentEvents } from './live-events';
import { UploadDialog } from './upload-dialog';

/** Uploaded invoices and bills of one SP. `?new` opens the upload dialog, `?item` the review drawer. */
export function DocumentsPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  useDocumentEvents(spId);
  const initialKind: DocumentKind | undefined = undefined;
  return (
    <>
      <ListView
        definition={documentsListDef}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listDocuments(spId, input)}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Upload />{t('documents.upload_invoice')} / {t('documents.upload_bill')}</Button>}
      />
      <DocumentSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} />
      <UploadDialog spId={spId} open={!!search.new} onClose={() => onSearch({ new: undefined })} onOpenDocument={(id) => onSearch({ new: undefined, item: id })} {...(initialKind ? { initialKind } : {})} />
    </>
  );
}
