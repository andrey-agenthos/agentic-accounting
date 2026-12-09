import { ApiError } from '@sp/api-client';
import type { Suggestion, TransactionDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, Code, Combobox, DateText, Field, Input, Money, Percent, Select, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, EyeOff, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { decideTransaction, fetchCustomerOptions, fetchTransaction, listInvoices } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { CreditNotePicker, refundAmount, useRefundableCreditNotes } from './credit-note-picker';
import { REVIEW_TYPE_STATUS } from './definition';
import { useCan } from '../statements/use-role';
import { errorText } from '@/shared/error-text';

const IN_CLASSES = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'IGNORE'] as const;
const OUT_CLASSES = ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'REFUND_OUT', 'IGNORE'] as const;
const OPEN = ['REVIEW', 'REVIEW_NO_SUGGESTION', 'PENDING'];
const DONE = ['AUTO', 'CONFIRMED', 'MANUAL', 'IGNORED'];

const classLabel = (c: string) => `line_class.${c}` as MessageKey;

export function SuggestionCard({ s, index, onAccept, disabled }: { s: Suggestion; index: number; onAccept?: (i: number) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <div className="rounded-md border border-line bg-subtle p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold">{t(classLabel(s.class))}</span>
        <div className="flex items-center gap-2">
          <span className="text-[11.5px] text-fg-faint">{t(`matching.source.${s.source}` as MessageKey)}</span>
          <Percent value={s.score} />
        </div>
      </div>
      {s.customer_name || s.invoice_number ? (
        <div className="mt-0.5 flex items-center justify-between text-[13px] text-fg-muted">
          <span>{s.customer_name}</span>
          {s.invoice_number ? <Code>{s.invoice_number}</Code> : null}
        </div>
      ) : null}
      {s.write_off ? <p className="mt-1 text-[12.5px] text-fg-muted">{t('review.writes_off')}</p> : null}
      <ul className="mt-2 space-y-0.5 text-[12.5px] text-fg-muted">
        {s.evidence.map((e, i) => (
          <li key={i}>• {t(`matching.evidence.${e.code}` as MessageKey, e.params ?? {})}</li>
        ))}
      </ul>
      {onAccept ? (
        <Button size="sm" variant={index === 0 ? 'primary' : 'secondary'} className="mt-2.5" disabled={disabled} onClick={() => onAccept(index)}>
          <Check />{t('review.accept_n', { n: index + 1 })}
        </Button>
      ) : null}
    </div>
  );
}

/** The review item: one-click answers first, any other answer below (business 12.5.2). */
export function ReviewSheet({ spId, id, onClose, onNext, onBack, context }: {
  spId: string; id: string | undefined; onClose: () => void; onNext?: () => void; onBack?: (() => void) | undefined;
  /** Shown above the line: whose line it is and shortcuts to fix it elsewhere (the firm-wide transactions screen). */
  context?: (line: TransactionDetail) => ReactNode;
}) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const reviewer = can('review:decide');
  const { data: line } = useQuery({ queryKey: ['sp', spId, 'line', id], queryFn: () => fetchTransaction(spId, id!), enabled: !!id });
  const [pickClass, setPickClass] = useState<string | undefined>();
  const [pickCustomer, setPickCustomer] = useState<string | undefined>();
  const [pickInvoice, setPickInvoice] = useState<string | undefined>();
  const [pickNote, setPickNote] = useState<string | undefined>();
  const [partAmount, setPartAmount] = useState('');
  const [writeOff, setWriteOff] = useState(false);
  const [remember, setRemember] = useState(true);
  const customers = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId), enabled: !!id && reviewer });
  const invoices = useQuery({
    queryKey: ['sp', spId, 'open-invoices', pickCustomer],
    queryFn: () => listInvoices(spId, { first: 100, filter: { and: [{ customer_id: { eq: pickCustomer! } }, { status: { in: ['ISSUED', 'PARTIAL', 'OVERDUE'] } }] } }),
    enabled: !!id && reviewer && pickClass === 'CUSTOMER_PAYMENT' && !!pickCustomer,
  });

  const notes = useRefundableCreditNotes(spId, !!id && reviewer && pickClass === 'REFUND_OUT');
  const reset = () => { setPickClass(undefined); setPickCustomer(undefined); setPickInvoice(undefined); setPickNote(undefined); setPartAmount(''); setWriteOff(false); };
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const decide = useMutation({
    mutationFn: (d: Parameters<typeof decideTransaction>[2]) => decideTransaction(spId, id!, d),
    onSuccess: (row: TransactionDetail, d) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      // Firm screens (overview, send run, firm-wide transactions) count open lines too.
      void qc.invalidateQueries({ queryKey: ['firm'] });
      reset();
      if (d.action === 'UNDO') { toast.success(t('review.undone')); qc.setQueryData(['sp', spId, 'line', id], row); return; }
      toast.success(t('review.undo_toast'));
      if (onNext) onNext(); else onClose();
    },
    onError: fail,
  });

  if (!line) return <Sheet open={!!id} onOpenChange={(o) => !o && onClose()} />;
  const open = OPEN.includes(line.resolution);
  const decided = DONE.includes(line.resolution);
  const rt = line.review_type ? REVIEW_TYPE_STATUS[line.review_type] : undefined;
  const classes = line.direction === 'IN' ? IN_CLASSES : OUT_CLASSES;
  const base = { expected_version: line.version };
  const invoiceOptions = (invoices.data?.items ?? []).map((i) => ({ value: i.id, label: i.number ?? i.id, hint: i.open_amount }));
  const chosenInvoice = invoices.data?.items.find((i) => i.id === pickInvoice);
  const choose = () => {
    if (!pickClass) return;
    const allocations = pickClass === 'CUSTOMER_PAYMENT' && pickInvoice ? [{ invoice_id: pickInvoice, amount: partAmount || chosenInvoice?.open_amount || line.amount, ...(writeOff ? { write_off: true } : {}) }] : undefined;
    if (pickClass === 'REFUND_OUT') {
      if (!pickNote) return;
      decide.mutate({ ...base, action: 'CHOOSE', class: 'REFUND_OUT', remember, allocations: [{ invoice_id: pickNote, amount: refundAmount(line.amount, notes.data?.find((x) => x.note.id === pickNote)?.due) }] });
      return;
    }
    decide.mutate({
      ...base, action: 'CHOOSE', class: pickClass as (typeof classes)[number], remember,
      ...(pickCustomer && ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE'].includes(pickClass) ? { customer_id: pickCustomer } : {}),
      ...(pickInvoice && pickClass === 'CUSTOMER_PAYMENT' ? { invoice_id: pickInvoice } : {}),
      ...(allocations ? { allocations, write_off: writeOff } : {}),
    });
  };
  const top = line.suggestions[0];
  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <SheetContent
        onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
        title={line.counterparty}
        description={<DateText value={line.posted_at} />}
        footer={
          reviewer && open ? (
            <>
              <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'IGNORE', remember })}><EyeOff />{t('review.ignore')}</Button>
              <Button className="flex-1" disabled={decide.isPending || !top} onClick={() => decide.mutate({ ...base, action: 'ACCEPT', remember, suggestion_index: 0 })}><Check />{t(`review.primary.${line.review_type && ['IN_MATCH', 'IN_DIFF', 'IN_UNKNOWN', 'OUT_CATEGORY'].includes(line.review_type) ? line.review_type : 'generic'}` as MessageKey)}</Button>
            </>
          ) : reviewer && decided ? (
            <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'UNDO' })}><Undo2 />{t('review.undo')}</Button>
          ) : undefined
        }
      >
        {context ? context(line) : null}
        <DetailSection>
          <div className="flex items-end justify-between gap-3">
            <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={line.amount} currency={line.currency} tone="auto" /></div>
            {rt ? <StatusBadge tone={rt.tone}>{t(rt.label)}</StatusBadge> : null}
          </div>
          <p className="mt-2 text-[13px] text-fg-muted">{line.description || '—'}</p>
          {line.ask_sp ? <p className="mt-1 text-[12.5px] text-fg-faint">{t('review.asked_badge')}</p> : null}
        </DetailSection>
        <DetailSection>
          <dl>
            <DetailRow label={t('statements.col.reference')}><Code>{line.reference || '—'}</Code></DetailRow>
            <DetailRow label={t('statements.detail_account')}><Code>{line.counterparty_account || '—'}</Code></DetailRow>
            {decided && line.matched ? <DetailRow label={t('statements.col.matched')}>{line.matched}</DetailRow> : null}
          </dl>
        </DetailSection>
        {reviewer ? (
          <DetailSection title={t('review.suggestions')}>
            {line.suggestions.length > 0 ? (
              <div className="space-y-2">{line.suggestions.map((s, i) => <SuggestionCard key={i} s={s} index={i} {...(open ? { onAccept: (n: number) => decide.mutate({ ...base, action: 'ACCEPT', remember, suggestion_index: n }), disabled: decide.isPending } : {})} />)}</div>
            ) : (
              <p className="text-[13px] text-fg-muted">{t('review.no_suggestion')}</p>
            )}
            <p className="mt-2 text-[11.5px] text-fg-faint">{t('review.keys')}</p>
          </DetailSection>
        ) : null}
        {reviewer && open ? (
          <DetailSection title={t('review.other_options')}>
            <div className="space-y-3">
              <Field label={t('review.pick_type')}>
                <Select value={pickClass} onValueChange={(v) => { setPickClass(v); setPickInvoice(undefined); }} placeholder={t('statements.detail_pick_class')} options={classes.map((c) => ({ value: c, label: t(classLabel(c)) }))} />
              </Field>
              {pickClass === 'CUSTOMER_PAYMENT' || pickClass === 'INCOME_NO_INVOICE' ? (
                <Field label={t('review.pick_customer')}>
                  <Combobox
                    value={pickCustomer} onChange={(v) => { setPickCustomer(v); setPickInvoice(undefined); }} placeholder={t('statements.detail_pick_customer')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')}
                    options={(customers.data ?? []).map((c) => ({ value: c.id, label: c.name, ...(c.city ? { hint: c.city } : {}) }))}
                  />
                </Field>
              ) : null}
              {pickClass === 'CUSTOMER_PAYMENT' && pickCustomer ? (
                <>
                  <Field label={t('review.pick_invoice')}>
                    <Combobox value={pickInvoice} onChange={setPickInvoice} placeholder={t('review.pick_invoice_ph')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')} options={invoiceOptions} />
                  </Field>
                  {pickInvoice ? (
                    <>
                      <Field label={t('review.part_amount')} hint={t('review.part_hint')}>
                        <Input inputMode="decimal" value={partAmount} onChange={(e) => setPartAmount(e.target.value)} placeholder={chosenInvoice?.open_amount ?? ''} />
                      </Field>
                      <label className="flex items-start gap-2.5 text-[13.5px]"><Checkbox checked={writeOff} onCheckedChange={(c) => setWriteOff(c === true)} className="mt-0.5" />{t('review.writes_off')}</label>
                    </>
                  ) : null}
                </>
              ) : null}
              {pickClass === 'REFUND_OUT' ? <CreditNotePicker spId={spId} value={pickNote} onChange={setPickNote} /> : null}
              <label className="flex items-start gap-2.5 text-[13.5px]"><Checkbox checked={remember} onCheckedChange={(c) => setRemember(c === true)} className="mt-0.5" />{t('review.remember')}</label>
              <Button variant="soft" disabled={decide.isPending || !pickClass || (pickClass === 'CUSTOMER_PAYMENT' && !pickCustomer) || (pickClass === 'REFUND_OUT' && !pickNote)} onClick={choose}>{t('review.apply')}</Button>
            </div>
          </DetailSection>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
