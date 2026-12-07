import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Plus } from 'lucide-react';
import { listCustomers } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { customerList } from './definition';
import { CustomerDialog } from './customer-dialog';
import { CustomerDetailSheet } from './detail-sheet';

export function CustomersPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  return (
    <>
      <ListView
        definition={customerList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listCustomers(spId, input)}
        queryScope={['sp', spId]}
        onOpenRow={(r) => onSearch({ item: r.id })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('customers.new')}</Button>}
      />
      <CustomerDetailSheet
        spId={spId}
        id={search.item}
        onClose={() => onSearch({ item: undefined })}
        onEdit={(id) => onSearch({ edit: id })}
      />
      <CustomerDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} onClose={() => onSearch({ new: undefined, edit: undefined })} />
    </>
  );
}
