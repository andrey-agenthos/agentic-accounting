import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Plus } from 'lucide-react';
import { listSps } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { spList } from './definition';
import { SpDetailSheet } from './detail-sheet';
import { SpWizard } from './wizard';

export function SpsPage({ search, onSearch }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const step = search.step ?? 1;
  return (
    <>
      <ListView
        definition={spList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={listSps}
        queryScope={['firm', 'sps']}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true, step: 1 })}><Plus />{t('sps.new')}</Button>}
      />
      <SpDetailSheet id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ item: undefined, edit: id, step: 1 })} />
      <SpWizard
        open={!!search.new || !!search.edit}
        id={search.edit}
        step={step}
        onStep={(next, id) => onSearch({ new: undefined, edit: id ?? search.edit, step: next })}
        onClose={() => onSearch({ new: undefined, edit: undefined, step: undefined })}
      />
    </>
  );
}
