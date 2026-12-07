import { ApiError } from '@sp/api-client';
import type { InvoiceRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Textarea, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { setInvoiceStatus } from '@/api';

function Body({ spId, invoice, target, onClose }: { spId: string; invoice: Pick<InvoiceRow, 'id' | 'version'>; target: 'CANCELLED' | 'DECLINED'; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const change = useMutation({
    mutationFn: () => setInvoiceStatus(spId, invoice, target, reason.trim()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      toast(t('invoices.status_changed'));
      onClose();
    },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  const submit = () => (reason.trim() ? change.mutate() : setMissing(true));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t(target === 'CANCELLED' ? 'invoices.reason_title_cancelled' : 'invoices.reason_title_declined')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="danger" disabled={change.isPending} onClick={submit}>{t(target === 'CANCELLED' ? 'invoices.detail_cancel' : 'invoices.detail_decline')}</Button>
          </>
        }
      >
        <Field label={t('invoices.reason_label')} error={missing ? t('common.required') : undefined}>
          <Textarea autoFocus rows={3} value={reason} onChange={(e) => { setReason(e.target.value); setMissing(false); }} />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

/** Cancel and decline need a reason (business 17.1.2): a small prompt, shared by the list dropdown and the drawer. */
export function ReasonDialog({ spId, invoice, target, onClose }: { spId: string; invoice: Pick<InvoiceRow, 'id' | 'version'> | null; target: 'CANCELLED' | 'DECLINED'; onClose: () => void }) {
  return invoice ? <Body key={`${invoice.id}:${target}`} spId={spId} invoice={invoice} target={target} onClose={onClose} /> : null;
}
