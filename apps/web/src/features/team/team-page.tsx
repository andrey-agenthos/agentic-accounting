import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Plus } from 'lucide-react';
import { listTeam } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { teamListDef } from './definition';
import { InviteDialog } from './invite-dialog';
import { MemberSheet } from './member-sheet';

export function TeamPage({ search, onSearch }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  return (
    <>
      <ListView
        definition={teamListDef}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={listTeam}
        queryScope={['firm']}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('team.new')}</Button>}
      />
      <MemberSheet id={search.item} onClose={() => onSearch({ item: undefined })} />
      <InviteDialog open={!!search.new} onClose={() => onSearch({ new: undefined })} />
    </>
  );
}
