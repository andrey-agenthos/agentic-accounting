import { useT } from '@sp/messages/react';
import { Button, ListView, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { listInvoices, setInvoiceStatus, useCustomerOptions } from '@/api';
import type { InvoiceStatus } from '@/mock/data';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { invoiceList } from './definition';
import { InvoiceDetailSheet } from './detail-sheet';
import { InvoiceDialog } from './invoice-dialog';

export function InvoicesPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const customerOptions = useCustomerOptions(spId);
  const t = useT();
  const qc = useQueryClient();
  const status = useMutation({
    mutationFn: (v: { id: string; status: InvoiceStatus }) => setInvoiceStatus(spId, v.id, v.status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast(t('invoices.status_changed'));
    },
  });
  return (
    <>
      <ListView
        definition={invoiceList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listInvoices(spId, input)}
        queryScope={['sp', spId]}
        entities={{ customer_id: customerOptions }}
        onOpenRow={(r) => onSearch({ item: r.id })}
        onStatusChange={(row, _k, v) => status.mutate({ id: row.id, status: v as InvoiceStatus })}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('invoices.new')}</Button>}
      />
      <InvoiceDetailSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} />
      <InvoiceDialog spId={spId} open={!!search.new} onClose={() => onSearch({ new: undefined })} />
    </>
  );
}
