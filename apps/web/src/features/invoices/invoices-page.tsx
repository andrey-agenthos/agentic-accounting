import { ApiError } from '@sp/api-client';
import type { InvoiceRow, ManualStatus } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ListView, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fetchCustomerOptions, setInvoiceStatus } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { listInvoices } from '@/api';
import { invoiceList } from './definition';
import { InvoiceDetailSheet } from './detail-sheet';
import { InvoiceDialog } from './invoice-dialog';
import { PayDialog } from './pay-dialog';
import { ReasonDialog } from './reason-dialog';
import { errorText } from '@/shared/error-text';

type Pending = { row: InvoiceRow; target: 'PAID' | 'CANCELLED' | 'DECLINED' };

export function InvoicesPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const { data: customers = [] } = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId) });
  const entities = useMemo(() => ({ customer_id: customers.map((c) => ({ value: c.id, label: c.name, hint: c.city ?? '' })) }), [customers]);
  const status = useMutation({
    mutationFn: (v: { row: InvoiceRow; status: ManualStatus }) => setInvoiceStatus(spId, v.row, v.status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast(t('invoices.status_changed'));
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  /** PAID, CANCELLED and DECLINED need input (date and amount, or a reason); the rest apply at once (business 17.1.3). */
  const onStatus = (row: InvoiceRow, value: string) => {
    if (value === row.status) return;
    if (value === 'PAID' || value === 'CANCELLED' || value === 'DECLINED') setPending({ row, target: value });
    else if (value === 'SENT' || value === 'ISSUED') status.mutate({ row, status: value });
    else toast.error(t('errors.INVALID_STATE'));
  };
  return (
    <>
      <ListView
        definition={invoiceList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listInvoices(spId, input)}
        queryScope={['sp', spId]}
        entities={entities}
        onOpenRow={(r) => onSearch({ item: r.id })}
        onStatusChange={(row, _k, v) => onStatus(row, v)}
        actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('invoices.new')}</Button>}
      />
      <InvoiceDetailSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch(id === search.item ? { edit: id } : { item: undefined, edit: id })} onOpen={(id) => onSearch({ item: id })} />
      <InvoiceDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} onClose={() => onSearch({ new: undefined, edit: undefined })} />
      <PayDialog spId={spId} invoice={pending?.target === 'PAID' ? pending.row : null} onClose={() => setPending(null)} />
      <ReasonDialog
        spId={spId}
        invoice={pending && pending.target !== 'PAID' ? pending.row : null}
        target={pending && pending.target !== 'PAID' ? pending.target : 'CANCELLED'}
        onClose={() => setPending(null)}
      />
    </>
  );
}
