import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Upload } from 'lucide-react';
import { confirmLine, listStatementLines, setLineResolution } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useQueryClient } from '@tanstack/react-query';
import { statementList } from './definition';
import { StatementDetailSheet } from './detail-sheet';

export function StatementsPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['sp', spId] });
  const definition = {
    ...statementList,
    bulkActions: [
      { key: 'confirm', label: 'bulk.confirm' as const, run: async (ids: readonly string[]) => { await Promise.all(ids.map((id) => confirmLine(spId, id))); await refresh(); } },
      { key: 'ignore', label: 'bulk.ignore' as const, run: async (ids: readonly string[]) => { await Promise.all(ids.map((id) => setLineResolution(spId, id, 'IGNORED'))); await refresh(); } },
    ],
  };
  return (
    <>
      <ListView
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listStatementLines(spId, input)}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary"><Upload />{t('statements.upload')}</Button>}
      />
      <StatementDetailSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} />
    </>
  );
}
