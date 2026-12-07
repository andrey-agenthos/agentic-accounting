import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Upload } from 'lucide-react';
import { listStatements } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { StatementFileSheet } from './file-sheet';
import { statementFilesList } from './files-definition';
import { useLiveEvents } from './live-events';
import { UploadDialog } from './upload-dialog';

export function StatementFilesPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  useLiveEvents(spId);
  return (
    <>
      <ListView
        definition={statementFilesList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listStatements(spId, input)}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Upload />{t('statements.upload')}</Button>}
      />
      <StatementFileSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} />
      <UploadDialog spId={spId} open={!!search.new} onClose={() => onSearch({ new: undefined })} />
    </>
  );
}
