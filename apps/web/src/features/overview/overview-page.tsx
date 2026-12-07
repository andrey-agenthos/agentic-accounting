import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Mail } from 'lucide-react';
import { listOverview } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { overviewList } from './definition';
import { OverviewDetailSheet } from './detail-sheet';

export function OverviewPage({ search, onSearch }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  return (
    <>
      <ListView
        definition={overviewList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={listOverview}
        queryScope={['firm']}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary"><Mail />{t('overview.send_all')}</Button>}
      />
      <OverviewDetailSheet id={search.item} onClose={() => onSearch({ item: undefined })} />
    </>
  );
}
