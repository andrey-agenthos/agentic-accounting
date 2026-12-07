import { useT } from '@sp/messages/react';
import { Button, DateText, Dialog, DialogContent, Field, Input, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { closeFirm } from '@/api';
import { Card, useErrorToast } from './common';

/** Closing the firm (business 19.6): cancels the subscription; books stay read-only for the retention period. */
export function CloseFirmCard({ firmName, closedAt }: { firmName: string; closedAt: string | null }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const close = useMutation({
    mutationFn: () => closeFirm(typed),
    onSuccess: () => { void qc.invalidateQueries(); toast.success(t('settings.close_done')); setOpen(false); },
    onError,
  });
  return (
    <Card title={t('settings.close_title')} hint={t('settings.close_hint')}>
      {closedAt ? <p className="text-[13.5px]">{t('settings.close_closed_at')} <DateText value={closedAt} /></p> : <div><Button variant="danger" onClick={() => setOpen(true)}>{t('settings.close_action')}</Button></div>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t('settings.close_title')}
          footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button><Button variant="danger" disabled={typed !== firmName || close.isPending} onClick={() => close.mutate()}>{t('settings.close_action')}</Button></>}
        >
          <p className="mb-3 text-[13.5px] text-fg-muted">{t('settings.close_body')}</p>
          <Field label={t('settings.close_type_name', { name: firmName })}><Input value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
