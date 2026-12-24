import { ApiError } from '@sp/api-client';
import { formatMoneyParts } from '@sp/domain';
import type { Suggestion, TransactionDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, Code, Combobox, DateText, Disclosure, Field, InfoTip, Input, Money, Percent, Select, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, EyeOff, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { decideTransaction, fetchCustomerOptions, fetchTransaction, listInvoices } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { CreditNotePicker, refundAmount, useRefundableCreditNotes } from './credit-note-picker';
import { REVIEW_TYPE_STATUS } from './definition';
import { awaitsCategory, canPickCategory, CategoryName, isExpenseLine, LineCategoryField } from '../statements/line-category';
import { useCan } from '../statements/use-role';
import { errorText } from '@/shared/error-text';
import { UNDO_TOAST_MS } from '@/shared/config';

const IN_CLASSES = ['CUSTOMER_PAYMENT', 'INCOME_NO_INVOICE', 'OWN_TRANSFER_IN', 'IGNORE'] as const;
const OUT_CLASSES = ['EXPENSE', 'BANK_FEE', 'OWN_TRANSFER_OUT', 'REFUND_OUT', 'IGNORE'] as const;
const OPEN = ['REVIEW', 'REVIEW_NO_SUGGESTION', 'PENDING'];
const DONE = ['AUTO', 'CONFIRMED', 'MANUAL', 'IGNORED'];

const classLabel = (c: string) => `line_class.${c}` as MessageKey;

/** Evidence params that are amounts: shown as numbers of the app (`70,00`), without a currency, which the line already shows. */
const AMOUNT_PARAMS = new Set(['paid', 'open']);
const evidenceParams = (params: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(params ?? {}).map(([k, v]) => [k, AMOUNT_PARAMS.has(k) && /^-?\d+(\.\d+)?$/.test(v) ? formatMoneyParts(v).number : v]));

/** Evidence that lowers the confidence: shown with a warning mark instead of a check, so the reason for a score below 100% is visible. */
const CAUTION_EVIDENCE = new Set([
  'AMOUNT_LESS_THAN_OPEN', 'AMOUNT_MORE_THAN_OPEN', 'DIFFERENCE_PCT', 'AMOUNT_UNUSUAL', 'PAYER_SHARED',
  'RULE_TARGET_MISSING', 'SPLIT_AMBIGUOUS', 'NO_CANDIDATE', 'RULE_SUGGEST', 'CUSTOMER_NAME_MATCH',
  'AMOUNT_LESS_THAN_OBLIGATION', 'AMOUNT_MORE_THAN_OBLIGATION', 'NO_OBLIGATION_FOR_PERIOD', 'NO_PERIOD_LOOKBACK',
]);

export function SuggestionCard({ spId, s, index, onAccept, disabled, acceptLabel }: { spId: string; s: Suggestion; index: number; onAccept?: (i: number) => void; disabled?: boolean; acceptLabel?: string }) {
  const t = useT();
  return (
    <div className={index === 0 ? 'rounded-lg border-2 border-accent p-3.5' : 'rounded-lg border border-line bg-subtle p-3.5'}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold">{t(classLabel(s.class))}</div>
          {s.customer_name || s.invoice_number ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-fg-muted">
              <span>{s.customer_name}</span>
              {s.invoice_number ? <Code>{s.invoice_number}</Code> : null}
            </div>
          ) : null}
          {s.category_id ? <div className="mt-0.5 text-[13px] text-fg-muted"><CategoryName spId={spId} id={s.category_id} /></div> : null}
          {s.obligations.length > 0 ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-fg-muted">
              {s.obligations.map((o) => (
                <span key={o.obligation_id} className="inline-flex items-center gap-1.5"><Code>{`${o.period.slice(5, 7)}/${o.period.slice(0, 4)}`}</Code><Money amount={o.amount} currency="BAM" /></span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex flex-none items-center gap-1.5 text-[12.5px] text-fg-muted">
          <span>{t(`matching.source.${s.source}` as MessageKey)}</span>
          <Percent value={s.score} className="text-[13px] font-medium text-fg" />
          <InfoTip label={t('matching.source_info_label')} content={t(`matching.source_info.${s.source}` as MessageKey)} />
        </div>
      </div>
      {s.write_off ? <p className="mt-1 text-[12.5px] text-fg-muted">{t('review.writes_off')}</p> : null}
      <ul className="mt-2.5 space-y-1 text-[12.5px] text-fg-muted">
        {s.evidence.map((e, i) => {
          const caution = CAUTION_EVIDENCE.has(e.code);
          const Icon = caution ? AlertCircle : Check;
          return (
            <li key={i} className="flex items-start gap-1.5">
              <Icon className={caution ? 'mt-0.5 size-3.5 flex-none text-st-warning' : 'mt-0.5 size-3.5 flex-none text-st-success'} aria-hidden />
              <span>{t(`matching.evidence.${e.code}` as MessageKey, evidenceParams(e.params))}</span>
            </li>
          );
        })}
      </ul>
      {onAccept ? (
        <Button size="sm" variant={index === 0 ? 'primary' : 'secondary'} className="mt-3 w-full" disabled={disabled} onClick={() => onAccept(index)}>
          <Check />{index === 0 && acceptLabel ? acceptLabel : t('review.accept_n', { n: index + 1 })}
        </Button>
      ) : null}
    </div>
  );
}

/** The review item: one-click answers first, any other answer below (business 12.5.2). */
export function ReviewSheet({ spId, id, onClose, onNext, onBack, spName, notice, alternatives }: {
  spId: string; id: string | undefined; onClose: () => void; onNext?: () => void; onBack?: (() => void) | undefined;
  /** The entrepreneur the line belongs to (firm-wide screens): shown under the title. */
  spName?: string | undefined;
  /** A warning panel under the amount (an open line blocks the obligations email). */
  notice?: (line: TransactionDetail) => ReactNode;
  /** Shown right after the suggestions: what to do when the suggestion is not right (make or upload the document, ask the entrepreneur). */
  alternatives?: (line: TransactionDetail) => ReactNode;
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
  /** Rolls a decision back from its toast, after the sheet has moved on: the row carries the line id and its new version. */
  const undoDecision = async (row: TransactionDetail) => {
    try {
      const back = await decideTransaction(spId, row.id, { expected_version: row.version, action: 'UNDO' });
      qc.setQueryData(['sp', spId, 'line', row.id], back);
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      void qc.invalidateQueries({ queryKey: ['firm'] });
      toast.success(t('review.undone'));
    } catch (e) { fail(e); }
  };
  const decide = useMutation({
    mutationFn: (d: Parameters<typeof decideTransaction>[2]) => decideTransaction(spId, id!, d),
    onSuccess: (row: TransactionDetail, d) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      // Firm screens (overview, send run, firm-wide transactions) count open lines too.
      void qc.invalidateQueries({ queryKey: ['firm'] });
      reset();
      if (d.action === 'CATEGORIZE' && (awaitsCategory(row) || (line && isExpenseLine(line)))) {
        // Nothing to move on from: the line was an expense already, or it asks whether it is one typed by hand.
        qc.setQueryData(['sp', spId, 'line', id], row);
        toast(t(awaitsCategory(row) ? 'statements.category_duplicate' : 'expenses.categorized'));
        return;
      }
      if (d.action === 'UNDO') { toast.success(t('review.undone')); qc.setQueryData(['sp', spId, 'line', id], row); return; }
      toast.success(t('review.undo_toast'), { duration: UNDO_TOAST_MS, action: { label: t('review.undo'), onClick: () => void undoDecision(row) } });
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
  const primaryLabel = t(`review.primary.${line.review_type && ['IN_MATCH', 'IN_DIFF', 'IN_UNKNOWN', 'OUT_CATEGORY', 'OUT_DUPLICATE'].includes(line.review_type) ? line.review_type : 'generic'}` as MessageKey);
  const hasSuggestions = line.suggestions.length > 0;
  const categoryNode = reviewer && canPickCategory(line) ? (
    <DetailSection><LineCategoryField spId={spId} line={line} remember={remember} onPick={(categoryId) => decide.mutate({ ...base, action: 'CATEGORIZE', category_id: categoryId, remember })} /></DetailSection>
  ) : null;
  const altNode = reviewer && open && alternatives ? alternatives(line) : null;
  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <SheetContent
        onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
        title={line.counterparty}
        description={<><DateText value={line.posted_at} />{spName ? ` · ${spName}` : ''}</>}
        footer={
          reviewer && open ? (
            <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'IGNORE', remember })}><EyeOff />{t('review.ignore')}</Button>
          ) : reviewer && decided ? (
            <Button variant="secondary" className="flex-1" disabled={decide.isPending} onClick={() => decide.mutate({ ...base, action: 'UNDO' })}><Undo2 />{t('review.undo')}</Button>
          ) : undefined
        }
      >
        <DetailSection>
          <div className="flex items-end justify-between gap-3">
            <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={line.amount} currency={line.currency} tone="auto" /></div>
            {rt ? <StatusBadge tone={rt.tone}>{t(rt.label)}</StatusBadge> : null}
          </div>
          <p className="mt-2 text-[13px] text-fg-muted">{line.description || '—'}</p>
          {line.ask_sp ? <p className="mt-1 text-[12.5px] text-fg-faint">{t('review.asked_badge')}</p> : null}
        </DetailSection>
        {open && notice ? <DetailSection>{notice(line)}</DetailSection> : null}
        {hasSuggestions ? null : categoryNode}
        {reviewer && (hasSuggestions || !categoryNode) ? (
          <DetailSection title={hasSuggestions && altNode ? t('review.step_suggestions') : t('review.suggestions')}>
            {line.suggestions.length > 0 ? (
              <div className="space-y-2">{line.suggestions.map((s, i) => <SuggestionCard key={i} spId={spId} s={s} index={i} acceptLabel={primaryLabel} {...(open ? { onAccept: (n: number) => decide.mutate({ ...base, action: 'ACCEPT', remember, suggestion_index: n }), disabled: decide.isPending } : {})} />)}</div>
            ) : (
              <p className="text-[13px] text-fg-muted">{t('review.no_suggestion')}</p>
            )}
          </DetailSection>
        ) : null}
        {hasSuggestions ? categoryNode : null}
        {altNode ? <DetailSection title={hasSuggestions ? t('review.step_alternatives') : t('review.resolve_title')}>{altNode}</DetailSection> : null}
        {reviewer && open ? (
          <DetailSection>
            <Disclosure title={t('review.other_options')}>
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
            </Disclosure>
          </DetailSection>
        ) : null}
        <DetailSection>
          <Disclosure title={t('review.details')} aside={line.reference ? <Code>{line.reference}</Code> : undefined} defaultOpen={decided}>
            <dl>
              <DetailRow label={t('statements.col.reference')}><Code>{line.reference || '—'}</Code></DetailRow>
              <DetailRow label={t('statements.detail_account')}><Code>{line.counterparty_account || '—'}</Code></DetailRow>
              {decided && line.matched ? <DetailRow label={t('statements.col.matched')}>{line.matched}</DetailRow> : null}
            </dl>
          </Disclosure>
        </DetailSection>
      </SheetContent>
    </Sheet>
  );
}
