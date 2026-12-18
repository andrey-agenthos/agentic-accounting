import { BILLING_INTERVALS, PAYMENT_METHODS, type BillingInterval, type PaymentMethod } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Money, Select, StatusBadge, type StatusTone, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { cancelBilling, fetchBilling, openBillingPortal, resumeBilling, setBillingPlan, startBillingCheckout } from '@/api';
import { DetailRow } from '../shared/detail';
import { Card, useErrorToast } from './common';

const TONE: Record<string, StatusTone> = { trialing: 'info', active: 'success', past_due: 'warning', paused: 'muted', cancelled: 'muted' };

export function BillingTab({ canManage }: { canManage: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { data } = useQuery({ queryKey: ['firm', 'billing'], queryFn: fetchBilling });
  const [method, setMethod] = useState<PaymentMethod | undefined>();
  const [interval, setInterval] = useState<BillingInterval | undefined>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const done = (msg: MessageKey) => () => { void qc.invalidateQueries({ queryKey: ['firm', 'billing'] }); toast.success(t(msg)); };
  const plan = useMutation({ mutationFn: () => setBillingPlan(method ?? data!.subscription.method ?? 'CARD', interval ?? data!.subscription.interval), onSuccess: done('billing.plan_saved'), onError });
  const cancel = useMutation({ mutationFn: cancelBilling, onSuccess: () => { setConfirmCancel(false); done('billing.cancelled')(); }, onError });
  // Card payment at the provider: the browser leaves for Stripe Checkout or the Billing Portal and returns to this tab.
  const toProvider = { onSuccess: (r: { url: string }) => { window.location.assign(r.url); }, onError };
  const checkout = useMutation({ mutationFn: (i: BillingInterval) => startBillingCheckout(i), ...toProvider });
  const portal = useMutation({ mutationFn: openBillingPortal, ...toProvider });
  const resume = useMutation({ mutationFn: resumeBilling, onSuccess: done('billing.resumed'), onError });
  if (!data) return null;
  const { subscription: s, pricing: p, next_charge: n, usage } = data;
  const subscribed = s.status === 'active' || s.status === 'past_due';
  const chosenMethod = method ?? s.method ?? 'CARD';
  const viaCheckout = data.card_provider === 'stripe' && chosenMethod === 'CARD' && !s.card_managed;
  return (
    <>
      <Card title={t('billing.title')} hint={t('billing.hint', { price: p.price_per_active_sp })}>
        <dl>
          <DetailRow label={t('billing.status')}>
            <StatusBadge tone={TONE[s.status] ?? 'neutral'}>{t(`billing.status.${s.status}` as MessageKey)}</StatusBadge>
          </DetailRow>
          {s.status === 'trialing' ? <DetailRow label={t('billing.trial_ends')}><DateText value={s.trial_ends_at} />{` (${t('billing.days_left', { count: s.trial_days_left })})`}</DetailRow> : null}
          {s.current_period_end ? <DetailRow label={t('billing.period_end')}><DateText value={s.current_period_end} /></DetailRow> : null}
          {s.grace_ends_at ? <DetailRow label={t('billing.grace_ends')}><DateText value={s.grace_ends_at} /></DetailRow> : null}
          <DetailRow label={t('billing.next_charge')}><Money amount={n.amount} /></DetailRow>
          <DetailRow label={t('billing.active_sps')}>{n.active_sps.length} × <Money amount={n.unit_price} /></DetailRow>
        </dl>
        {s.read_only ? <p className="rounded-md bg-st-warning/10 px-3 py-2 text-[13px]">{t('billing.read_only')}</p> : null}
        {s.cancel_at_period_end ? <p className="text-[13px] text-fg-muted">{t('billing.cancel_pending')}</p> : null}
      </Card>
      {canManage ? (
        <Card title={t('billing.plan_title')}>
          {s.card_managed ? null : <div className="grid gap-3 sm:grid-cols-2">
            <Select value={chosenMethod} onValueChange={(v) => setMethod(v as PaymentMethod)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`billing.method.${m}` as MessageKey) }))} />
            <Select value={interval ?? s.interval} onValueChange={(v) => setInterval(v as BillingInterval)} options={BILLING_INTERVALS.map((i) => ({ value: i, label: t(`billing.interval.${i}` as MessageKey) }))} />
          </div>}
          <div className="flex flex-wrap gap-2">
            {s.card_managed ? <Button variant="primary" disabled={portal.isPending} onClick={() => portal.mutate()}>{t('billing.manage_card')}</Button>
              : viaCheckout ? <Button variant="primary" disabled={checkout.isPending} onClick={() => checkout.mutate(interval ?? s.interval)}>{t('billing.pay_by_card')}</Button>
              : <Button variant="primary" disabled={plan.isPending} onClick={() => plan.mutate()}>{t(subscribed ? 'billing.change_plan' : 'billing.subscribe')}</Button>}
            {s.cancel_at_period_end ? <Button onClick={() => resume.mutate()}>{t('billing.resume')}</Button> : subscribed ? <Button variant="ghost" onClick={() => setConfirmCancel(true)}>{t('billing.cancel')}</Button> : null}
          </div>
        </Card>
      ) : null}
      <Card title={t('billing.usage_title')}>
        <dl>
          <DetailRow label={t('billing.usage_statements')}>{usage.statements.used} / {usage.statements.allowance}</DetailRow>
          <DetailRow label={t('billing.usage_ocr')}>
            {usage.ocr_credits.used} / {usage.ocr_credits.allowance}
            {usage.ocr_credits.extra > 0 ? <span className="text-fg-muted">{` ${t('billing.usage_ocr_extra', { count: usage.ocr_credits.extra })}`}</span> : null}
          </DetailRow>
          <DetailRow label={t('billing.usage_emails')}>{usage.invoice_emails.used} / {usage.invoice_emails.allowance}</DetailRow>
        </dl>
      </Card>
      <Card title={t('billing.invoices_title')}>
        {data.invoices.length === 0 ? <p className="text-[13px] text-fg-muted">{t('billing.invoices_empty')}</p> : null}
        <ul className="divide-y divide-line">
          {data.invoices.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]">
              <span><span className="font-medium">{i.number}</span> · <DateText value={i.period_start} short /> – <DateText value={i.period_end} short /></span>
              <span className="flex items-center gap-2">{i.url ? <a className="text-accent underline" href={i.url} target="_blank" rel="noreferrer">{t('billing.invoice_open')}</a> : null}<Money amount={i.amount} /><StatusBadge tone={i.status === 'PAID' ? 'success' : i.status === 'FAILED' ? 'danger' : 'warning'}>{t(`billing.invoice_status.${i.status}` as MessageKey)}</StatusBadge></span>
            </li>
          ))}
        </ul>
      </Card>
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} pending={cancel.isPending} destructive
        title={t('billing.cancel_title')} description={t('billing.cancel_body')} confirmLabel={t('billing.cancel')} cancelLabel={t('common.cancel')} onConfirm={() => cancel.mutate()} />
    </>
  );
}
