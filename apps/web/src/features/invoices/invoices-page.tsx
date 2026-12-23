import { ApiError } from '@sp/api-client';
import type { InvoiceRow, ManualStatus } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ListView, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FileClock, Plus, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fetchCustomerOptions, fetchSpBankAccounts, listDocuments, setInvoiceStatus } from '@/api';
import { encodeChips, type FilterChip } from '@sp/contracts';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { listInvoices } from '@/api';
import { DocumentSheet } from '../documents/document-sheet';
import { UploadDialog } from '../documents/upload-dialog';
import { useCan } from '../statements/use-role';
import { invoiceList } from './definition';
import { InvoiceDetailSheet } from './detail-sheet';
import { InvoiceDialog } from './invoice-dialog';
import { PayDialog } from './pay-dialog';
import { ReasonDialog } from './reason-dialog';
import { accountLabel } from '@/shared/bank-account';
import { errorText } from '@/shared/error-text';

const WAITING: FilterChip[] = [
  { field: 'kind', op: 'in', value: ['ISSUED_INVOICE'] },
  { field: 'status', op: 'in', value: ['UPLOADED', 'SCANNING', 'EXTRACTED', 'MANUAL', 'FAILED'] },
];

type Pending = { row: InvoiceRow; target: 'PAID' | 'CANCELLED' | 'DECLINED' };

export function InvoicesPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const mayUpload = useCan()('documents:write');
  // Uploaded invoices nobody confirmed yet: they are not invoices until then, so the list itself cannot show them.
  const waiting = useQuery({ queryKey: ['sp', spId, 'documents', 'waiting-invoices'], queryFn: () => listDocuments(spId, { first: 100, filter: { and: WAITING.map((c) => ({ [c.field]: { [c.op]: c.value } })) } }), enabled: mayUpload });
  const waitingCount = waiting.data?.items.length ?? 0;
  const [pending, setPending] = useState<Pending | null>(null);
  const { data: customers = [] } = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId) });
  const { data: banks } = useQuery({ queryKey: ['sp', spId, 'bank-accounts'], queryFn: () => fetchSpBankAccounts(spId) });
  const entities = useMemo(() => ({
    customer_id: customers.map((c) => ({ value: c.id, label: c.name, hint: c.city ?? '' })),
    payment_account_id: (banks?.rows ?? []).map((b) => ({ value: b.id, label: accountLabel(b) })),
  }), [customers, banks]);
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
        actions={
          <>
            {waitingCount > 0 ? (
              <Button variant="ghost" asChild>
                <Link to="/sp/$spId/documents" params={{ spId }} search={{ filter: encodeChips(WAITING) }}><FileClock />{t('invoices.uploads_waiting', { count: waitingCount })}</Link>
              </Button>
            ) : null}
            {mayUpload ? <Button variant="secondary" onClick={() => onSearch({ upload: true })}><Upload />{t('documents.upload_invoice')}</Button> : null}
            <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('invoices.new')}</Button>
          </>
        }
      />
      <InvoiceDetailSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch(id === search.item ? { edit: id } : { item: undefined, edit: id })} onOpen={(id) => onSearch({ item: id })} />
      <InvoiceDialog spId={spId} open={!!search.new || !!search.edit} id={search.edit} onClose={() => onSearch({ new: undefined, edit: undefined })} />
      <UploadDialog
        spId={spId} open={mayUpload && !!search.upload} initialKind="ISSUED_INVOICE" fixedKind single reviewAfterScan
        onClose={() => onSearch({ upload: undefined })} onOpenDocument={(id) => onSearch({ upload: undefined, document: id })}
      />
      <DocumentSheet
        spId={spId} id={search.document} onClose={() => onSearch({ document: undefined })}
        onConfirmed={(saved) => onSearch({ document: undefined, item: saved.result?.id ?? undefined })} onOpenInvoice={(id) => onSearch({ document: undefined, item: id })}
      />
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
