import { ApiError } from '@sp/api-client';
import { LINE_CLASS_VALUES, type Suggestion, type TransactionDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Code, Combobox, DateText, Field, Money, Percent, Select, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleCheck, EyeOff, FileText, Shuffle, Sparkles, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { decideTransaction, fetchCustomerOptions, fetchTransaction } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { CreditNotePicker, refundAmount, useRefundableCreditNotes } from '../matching/credit-note-picker';
import { RESOLUTIONS } from './definition';
import { awaitsCategory, canPickCategory, CategoryName, LineCategoryField } from './line-category';
import { useCan } from './use-role';
import { errorText } from '@/shared/error-text';

const IN_CLASSES = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'IGNORE'] as const;
const OUT_CLASSES = ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'REFUND_OUT', 'IGNORE'] as const;
const NEEDS_CUSTOMER = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE'];
const OPEN = ['REVIEW', 'REVIEW_NO_SUGGESTION', 'PENDING'];
const DONE = ['AUTO', 'CONFIRMED', 'MANUAL', 'IGNORED'];

const classLabel = (c: string) => `line_class.${c}` as MessageKey;

function SuggestionCard({ spId, s, currency }: { spId: string; s: Suggestion; currency: string }) {
  const t = useT();
  return (
    <div className="rounded-md border border-line bg-subtle p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold">{t(classLabel(s.class))}</span>
        <Percent value={s.score} />
      </div>
      {s.customer_name || s.invoice_number ? (
        <div className="mt-0.5 flex items-center justify-between text-[13px] text-fg-muted">
          <span>{s.customer_name}</span>
          {s.invoice_number ? <Code>{s.invoice_number}</Code> : null}
        </div>
      ) : null}
      {s.category_id ? <div className="mt-0.5 text-[13px] text-fg-muted"><CategoryName spId={spId} id={s.category_id} /></div> : null}
      <ul className="mt-2 space-y-0.5 text-[12.5px] text-fg-muted">
        {s.evidence.map((e, i) => (
          <li key={i}>• {t(`matching.evidence.${e.code}` as MessageKey, e.params ?? {})}</li>
        ))}
      </ul>
      <span className="sr-only"><Money amount="0.00" currency={currency} /></span>
    </div>
  );
}

export function StatementDetailSheet({ spId, id, onClose }: { spId: string; id: string | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const reviewer = can('review:decide');
  const { data: line } = useQuery({ queryKey: ['sp', spId, 'line', id], queryFn: () => fetchTransaction(spId, id!), enabled: !!id });
  const [pickClass, setPickClass] = useState<string | undefined>();
  const [pickCustomer, setPickCustomer] = useState<string | undefined>();
  const [pickNote, setPickNote] = useState<string | undefined>();
  const notes = useRefundableCreditNotes(spId, !!id && reviewer && pickClass === 'REFUND_OUT');
  const customers = useQuery({ queryKey: ['sp', spId, 'customer-options'], queryFn: () => fetchCustomerOptions(spId), enabled: !!id && reviewer });

  const done = (message?: MessageKey) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); if (message) toast.success(t(message)); };
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const decide = useMutation({
    mutationFn: (d: Parameters<typeof decideTransaction>[2]) => decideTransaction(spId, id!, d),
    onSuccess: (row: TransactionDetail, d) => {
      if (d.action === 'CATEGORIZE') {
        // The sheet stays: the category shows in place, or the question that must be answered first does.
        qc.setQueryData(['sp', spId, 'line', id], row);
        done(awaitsCategory(row) ? undefined : 'statements.category_done');
        if (awaitsCategory(row)) toast(t('statements.category_duplicate'));
        return;
      }
      done(d.action === 'UNDO' ? 'statements.undone' : 'statements.confirmed'); if (d.action !== 'UNDO') onClose(); else qc.setQueryData(['sp', spId, 'line', id], row);
    },
    onError: fail,
  });

  if (!line) return <Sheet open={!!id} onOpenChange={(o) => !o && onClose()} />;
  const res = RESOLUTIONS[line.resolution];
  const open = OPEN.includes(line.resolution);
  const decided = DONE.includes(line.resolution);
  const top = line.suggestions[0];
  const classes = line.direction === 'IN' ? IN_CLASSES : OUT_CLASSES;
  void LINE_CLASS_VALUES;
  const base = { expected_version: line.version };
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={line.counterparty}
        description={<DateText value={line.posted_at} />}
        footer={
          reviewer && open ? (
            <>
              <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'IGNORE', remember: true })}><EyeOff />{t('statements.detail_ignore')}</Button>
              <Button className="flex-1" disabled={decide.isPending || !top} onClick={() => decide.mutate({ ...base, action: 'ACCEPT', remember: true })}><Check />{t('statements.detail_confirm')}</Button>
            </>
          ) : reviewer && decided ? (
            <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'UNDO' })}><Undo2 />{t('statements.detail_undo')}</Button>
          ) : undefined
        }
      >
        <DetailSection>
          <div className="flex items-end justify-between gap-3">
            <div className="text-[28px] font-semibold leading-none tracking-tight">
              <Money amount={line.amount} currency={line.currency} tone="auto" />
            </div>
            {res ? <StatusBadge tone={res.tone}>{t(res.label)}</StatusBadge> : null}
          </div>
        </DetailSection>
        {reviewer && canPickCategory(line) ? (
          <DetailSection><LineCategoryField spId={spId} line={line} onPick={(categoryId) => decide.mutate({ ...base, action: 'CATEGORIZE', category_id: categoryId, remember: true })} /></DetailSection>
        ) : null}
        <DetailSection icon={FileText} title={t('statements.detail_raw')}>
          <dl>
            <DetailRow label={t('statements.col.description')}><span className="text-left">{line.description || '—'}</span></DetailRow>
            <DetailRow label={t('statements.col.reference')}><Code>{line.reference || '—'}</Code></DetailRow>
            <DetailRow label={t('statements.detail_account')}><Code>{line.counterparty_account || '—'}</Code></DetailRow>
            <DetailRow label={t('statements.col.statement')}><Code>{line.statement}</Code></DetailRow>
            {line.fee ? <DetailRow label={t('statements.detail_fee')}><Money amount={line.fee} currency={line.currency} /></DetailRow> : null}
          </dl>
        </DetailSection>
        {decided || line.matched ? (
          <DetailSection icon={CircleCheck} title={t('statements.detail_decision')}>
            <dl>
              <DetailRow label={t('statements.detail_class')}>{line.class ? t(classLabel(line.class)) : '—'}</DetailRow>
              {line.category_id ? <DetailRow label={t('expenses.col.category')}><CategoryName spId={spId} id={line.category_id} /></DetailRow> : null}
              {line.matched ? <DetailRow label={t('statements.col.matched')}>{line.matched}</DetailRow> : null}
            </dl>
          </DetailSection>
        ) : null}
        {reviewer ? (
          <DetailSection icon={Sparkles} title={t('statements.detail_suggestion')}>
            {line.suggestions.length > 0 ? (
              <div className="space-y-2">{line.suggestions.map((s, i) => <SuggestionCard key={i} spId={spId} s={s} currency={line.currency} />)}</div>
            ) : (
              <p className="text-[13px] text-fg-muted">{t('statements.not_matched')}</p>
            )}
          </DetailSection>
        ) : null}
        {reviewer && open ? (
          <DetailSection icon={Shuffle} title={t('statements.detail_other')}>
            <div className="space-y-3">
              <Field label={t('statements.detail_class')}>
                <Select value={pickClass} onValueChange={setPickClass} placeholder={t('statements.detail_pick_class')} options={classes.map((c) => ({ value: c, label: t(classLabel(c)) }))} />
              </Field>
              {pickClass && NEEDS_CUSTOMER.includes(pickClass) ? (
                <Field label={t('statements.detail_customer')}>
                  <Combobox
                    value={pickCustomer} onChange={setPickCustomer} placeholder={t('statements.detail_pick_customer')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')}
                    options={(customers.data ?? []).map((c) => ({ value: c.id, label: c.name, ...(c.city ? { hint: c.city } : {}) }))}
                  />
                </Field>
              ) : null}
              {pickClass === 'REFUND_OUT' ? <CreditNotePicker spId={spId} value={pickNote} onChange={setPickNote} /> : null}
              <Button
                variant="soft" disabled={decide.isPending || !pickClass || (pickClass === 'REFUND_OUT' && !pickNote) || (NEEDS_CUSTOMER.includes(pickClass) && pickClass === 'CUSTOMER_PAYMENT' && !pickCustomer)}
                onClick={() => decide.mutate(pickClass === 'REFUND_OUT' && pickNote ? { ...base, action: 'CHOOSE', class: 'REFUND_OUT', remember: true, allocations: [{ invoice_id: pickNote, amount: refundAmount(line.amount, notes.data?.find((x) => x.note.id === pickNote)?.due) }] } : { ...base, action: 'CHOOSE', class: pickClass as (typeof classes)[number], ...(pickCustomer && pickClass && NEEDS_CUSTOMER.includes(pickClass) ? { customer_id: pickCustomer } : {}), remember: true })}
              >
                {t('statements.detail_apply')}
              </Button>
            </div>
          </DetailSection>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
