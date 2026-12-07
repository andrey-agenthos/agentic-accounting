import { ApiError } from '@sp/api-client';
import type { InvoiceDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Field, Input, Skeleton, Textarea, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchSendDefaults, sendInvoice } from '@/api';

const parse = (v: string) => v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function SendForm({ spId, invoice, kind, defaults, onClose }: {
  spId: string; invoice: InvoiceDetail; kind: 'INVOICE' | 'REMINDER'; defaults: { to: string[]; subject: string; message: string; remaining_quota: number | null }; onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [to, setTo] = useState(defaults.to.join(', '));
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(defaults.subject);
  const [message, setMessage] = useState(defaults.message);
  const [invalid, setInvalid] = useState(false);
  const send = useMutation({
    mutationFn: () => sendInvoice(spId, invoice, { kind, to: parse(to), cc: parse(cc), subject, message }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('invoices.sent')); onClose(); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  const submit = () => {
    const all = [...parse(to), ...parse(cc)];
    if (parse(to).length === 0 || all.some((a) => !EMAIL.test(a))) return setInvalid(true);
    setInvalid(false);
    send.mutate();
  };
  return (
    <DialogContent
      width="md"
      title={t(kind === 'REMINDER' ? 'invoice_send.title_reminder' : 'invoice_send.title')}
      description={defaults.remaining_quota !== null ? t('invoice_send.quota', { count: defaults.remaining_quota }) : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button disabled={send.isPending || defaults.remaining_quota === 0} onClick={submit}>{t('invoice_send.submit')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('invoice_send.to')} hint={t('invoice_send.emails_hint')} error={invalid ? t('invoice_send.err_email') : undefined}><Input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label={t('invoice_send.cc')}><Input value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
        <Field label={t('invoice_send.subject')}><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label={t('invoice_send.message')}><Textarea rows={8} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
      </div>
    </DialogContent>
  );
}

/** "Pošalji" and "Pošalji podsjetnik": the recipients, subject and text come from the server and stay editable (business 17.2.6). */
export function SendDialog({ spId, invoice, kind, onClose }: { spId: string; invoice: InvoiceDetail | null; kind: 'INVOICE' | 'REMINDER'; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['sp', spId, 'send-defaults', invoice?.id, kind], queryFn: () => fetchSendDefaults(spId, invoice!.id, kind), enabled: !!invoice, gcTime: 0 });
  if (!invoice) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {data ? <SendForm spId={spId} invoice={invoice} kind={kind} defaults={data} onClose={onClose} /> : <DialogContent title="…" footer={null}><Skeleton className="h-40 w-full" /></DialogContent>}
    </Dialog>
  );
}
