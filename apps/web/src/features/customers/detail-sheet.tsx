import type { CustomerRow } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { countryName } from '@/shared/countries';
import { Button, Code, ConfirmDialog, Money, Sheet, SheetContent, StatusBadge, NumberText, DateText, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Contact, FileText, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { archiveCustomer, deleteCustomer, fetchCustomer } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import type { MessageKey } from '@sp/messages';
import { ApiError } from '@sp/api-client';
import { errorText } from '@/shared/error-text';

export function CustomerDetailSheet({ spId, id, onClose, onEdit }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<'archive' | 'delete' | null>(null);
  const { data: c } = useQuery({ queryKey: ['sp', spId, 'customer', id], queryFn: () => fetchCustomer(spId, id!), enabled: !!id });
  const done = (message: MessageKey) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t(message)); setConfirm(null); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); setConfirm(null); };
  const archive = useMutation({ mutationFn: (row: CustomerRow) => archiveCustomer(spId, row), onSuccess: (_, row) => done(row.archived ? 'customers.unarchived' : 'customers.archived'), onError: fail });
  const remove = useMutation({ mutationFn: () => deleteCustomer(spId, id!), onSuccess: () => { qc.removeQueries({ queryKey: ['sp', spId, 'customer', id] }); done('customers.deleted'); onClose(); }, onError: fail });
  const address = c ? [c.address, [c.postal_code, c.city].filter(Boolean).join(' '), countryName(c.country, t)].filter(Boolean).join(', ') : '';
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {c ? (
          <SheetContent
            title={c.name}
            description={[c.city, countryName(c.country, t)].filter(Boolean).join(', ')}
            actions={<Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(c.id)}><Pencil /></Button>}
            footer={
              <>
                <Button variant="secondary" onClick={() => (c.archived ? archive.mutate(c) : setConfirm('archive'))} disabled={archive.isPending}>
                  {c.archived ? <ArchiveRestore /> : <Archive />}{t(c.archived ? 'customers.unarchive' : 'customers.archive')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirm('delete')}><Trash2 />{t('customers.delete')}</Button>
              </>
            }
          >
            <DetailSection>
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-[12px] text-fg-muted">{t('customers.col.open')}</div>
                  <div className="text-[26px] font-semibold leading-tight"><Money amount={c.open_amount} currency={c.default_currency ?? 'BAM'} /></div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge tone={c.type === 'FOREIGN' ? 'info' : 'neutral'}>{t(`customer_type.${c.type}`)}</StatusBadge>
                  {c.archived ? <StatusBadge tone="neutral">{t('customers.archived_badge')}</StatusBadge> : null}
                  {c.missing.length > 0 ? <StatusBadge tone="warning">{t('customers.missing')}</StatusBadge> : null}
                </div>
              </div>
            </DetailSection>
            <DetailSection icon={Contact} title={t('customers.detail_contact')}>
              <dl>
                <DetailRow label={t('customers.col.jib')}><Code>{c.tax_id || '—'}</Code></DetailRow>
                <DetailRow label={t('customer_form.pdv')}><Code>{c.pdv_number || '—'}</Code></DetailRow>
                <DetailRow label={t('customers.col.email')}>{c.email || '—'}</DetailRow>
                <DetailRow label={t('customer_form.phone')}>{c.phone || '—'}</DetailRow>
                <DetailRow label={t('customer_form.address')}>{address || '—'}</DetailRow>
                <DetailRow label={t('customers.col.invoices')}><NumberText value={c.invoices_count} /></DetailRow>
                {c.last_invoice_at ? <DetailRow label={t('customers.col.last')}><DateText value={c.last_invoice_at} /></DetailRow> : null}
              </dl>
            </DetailSection>
            <DetailSection icon={FileText} title={t('customers.detail_recent')}>
              <p className="text-[13px] text-fg-muted">{t('customers.detail_none')}</p>
            </DetailSection>
          </SheetContent>
        ) : null}
      </Sheet>
      {c ? (
        <ConfirmDialog
          open={confirm !== null}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={t(confirm === 'delete' ? 'customers.delete_title' : 'customers.archive_title')}
          description={t(confirm === 'delete' ? 'customers.delete_body' : 'customers.archive_body', { name: c.name })}
          confirmLabel={t(confirm === 'delete' ? 'customers.delete' : 'customers.archive')}
          cancelLabel={t('common.cancel')}
          destructive={confirm === 'delete'}
          pending={archive.isPending || remove.isPending}
          onConfirm={() => (confirm === 'delete' ? remove.mutate() : archive.mutate(c))}
        />
      ) : null}
    </>
  );
}
