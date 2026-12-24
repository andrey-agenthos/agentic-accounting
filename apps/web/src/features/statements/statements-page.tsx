import type { TransactionRow } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListView, toast } from '@sp/ui';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Upload } from 'lucide-react';
import { decideTransaction, fetchTransaction, listTransactions, runMatching } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { statementList, withColumnAfter } from './definition';
import { useLineCategoryColumn, canPickCategory } from './line-category';
import { StatementDetailSheet } from './detail-sheet';
import { useLiveEvents } from './live-events';
import { UploadDialog } from './upload-dialog';
import { useCan } from './use-role';

export function StatementsPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  useLiveEvents(spId);
  const refresh = () => qc.invalidateQueries({ queryKey: ['sp', spId] });
  const reviewer = can('review:decide');
  const decideMany = async (ids: readonly string[], action: 'ACCEPT' | 'IGNORE') => {
    await Promise.all(ids.map(async (id) => decideTransaction(spId, id, { action, remember: true, expected_version: (await fetchTransaction(spId, id)).version })));
    await refresh();
  };
  const category = useLineCategoryColumn(spId, (id) => onSearch({ item: id }));
  const definition = {
    ...statementList,
    columns: withColumnAfter(statementList.columns, 'amount', category),
    // Phones: the picker on its own row of the card; a decided category that cannot change is in the details.
    card: { ...statementList.card, action: (r: TransactionRow) => (canPickCategory(r) ? category.render?.(r) ?? null : null) },
    bulkActions: reviewer
      ? [
          { key: 'confirm', label: 'bulk.confirm' as const, run: (ids: readonly string[]) => decideMany(ids, 'ACCEPT') },
          { key: 'ignore', label: 'bulk.ignore' as const, run: (ids: readonly string[]) => decideMany(ids, 'IGNORE') },
        ]
      : [],
  };
  const rematch = async () => { await runMatching(spId); await refresh(); toast.success(t('statements.rematched')); };
  return (
    <>
      <ListView
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listTransactions(spId, input)}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={
          <>
            {reviewer ? <Button variant="secondary" onClick={() => void rematch()}><RefreshCw />{t('statements.rematch')}</Button> : null}
            <Button variant="primary" onClick={() => onSearch({ new: true })}><Upload />{t('statements.upload')}</Button>
          </>
        }
      />
      <StatementDetailSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} />
      <UploadDialog spId={spId} open={!!search.new} onClose={() => onSearch({ new: undefined })} />
    </>
  );
}
