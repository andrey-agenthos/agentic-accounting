import { ApiError } from '@sp/api-client';
import type { Breakdown, TaxDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Calculator, FileDown, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { fetchTax, listForms, unmarkTaxPaid } from '@/api';
import { FormDownloads } from '../forms/downloads';
import { DetailRow, DetailSection } from '../shared/detail';
import { useCan } from '../statements/use-role';
import { TAX_STATE_STATUSES } from './definition';
import { formatDate } from '@sp/domain';
import { errorText } from '@/shared/error-text';
import { pct } from './format';


function Calculation({ b, t }: { b: Breakdown; t: ReturnType<typeof useT> }) {
  if (b.kind === 'CONTRIBUTIONS') {
    return (
      <div className="flex flex-col gap-3">
        {b.segments.map((s) => (
          <div key={`${s.from}-${s.activity}`}>
            <div className="mb-1 text-[12.5px] text-fg-muted">{t('taxes.segment', { from: s.from, to: s.to, activity: t(`taxes.activity.${s.activity}` as MessageKey), days: s.days })}</div>
            <dl>
              <DetailRow label={t('taxes.base')}><Money amount={s.base} /></DetailRow>
              {s.lines.map((l) => (
                <DetailRow key={l.code} label={t('taxes.line_rate', { name: t(`taxes.line.${l.code}` as MessageKey), rate: pct(l.rate) })}><Money amount={l.amount} /></DetailRow>
              ))}
              <DetailRow label={t('taxes.total')}><Money amount={s.total} /></DetailRow>
            </dl>
          </div>
        ))}
        <p className="text-[12.5px] text-fg-muted">{t('taxes.salary_used', { year: b.salary_year, amount: b.salary.replace('.', ',') })}{b.prorated ? ` · ${t('taxes.prorated')}` : ''}</p>
      </div>
    );
  }
  if (b.kind === 'INCOME_TAX_ADVANCE') {
    return (
      <dl>
        <DetailRow label={t('tax_advance.calc_advance')}><Money amount={b.advance} /></DetailRow>
        <DetailRow label={t('tax_advance.calc_from')}>{b.valid_from_month}</DetailRow>
        {b.note ? <DetailRow label={t('tax_advance.note')}>{b.note}</DetailRow> : null}
        <DetailRow label={t('taxes.calc_income')}><Money amount={b.income} /></DetailRow>
        <DetailRow label={t('taxes.calc_ytd')}><Money amount={b.ytd} /></DetailRow>
      </dl>
    );
  }
  return (
    <dl>
      <DetailRow label={t('taxes.calc_income')}><Money amount={b.income} /></DetailRow>
      <DetailRow label={t('taxes.calc_ytd')}><Money amount={b.ytd} /></DetailRow>
      <DetailRow label={t('taxes.calc_prev')}><Money amount={b.prev_ytd} /></DetailRow>
      <DetailRow label={t('taxes.calc_cum_ytd')}><Money amount={b.cum_ytd} /></DetailRow>
      <DetailRow label={t('taxes.calc_cum_prev')}><Money amount={b.cum_prev} /></DetailRow>
      <DetailRow label={t('taxes.calc_bracket')}>{`${b.bracket.from} - ${b.bracket.to}`}</DetailRow>
    </dl>
  );
}

/** Drawer of one obligation (business 15.2): the numbers behind the amount, the payments and the form. */
export function TaxSheet({ spId, id, onClose, onPay }: { spId: string; id: string | undefined; onClose: () => void; onPay: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const [removing, setRemoving] = useState<string | null>(null);
  const { data: tax } = useQuery({ queryKey: ['sp', spId, 'tax', id], queryFn: () => fetchTax(spId, id!), enabled: !!id });
  const { data: forms } = useQuery({
    queryKey: ['sp', spId, 'tax-form', id],
    queryFn: () => listForms(spId, { first: 1, filter: { and: [{ period_year: { eq: tax!.period_year } }, { period_month: { eq: tax!.period_month } }, { form: { eq: tax!.kind === 'CONTRIBUTIONS' ? '1002' : '1007' } }] } }),
    enabled: !!tax,
  });
  const form = forms?.items[0];
  const unmark = useMutation({
    mutationFn: (paymentId: string) => unmarkTaxPaid(spId, id!, paymentId),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setRemoving(null); toast(t('taxes.unmarked')); },
    onError: (e) => { setRemoving(null); toast.error(errorText(t, e)); },
  });
  const state = tax ? TAX_STATE_STATUSES[tax.state] : undefined;
  const diff = tax ? Number(tax.difference) : 0;
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {tax ? (
          <SheetContent
            title={t('taxes.sheet_title', { kind: t(`taxes.kind.${tax.kind}` as MessageKey), month: String(tax.period_month).padStart(2, '0'), year: tax.period_year })}
            description={t('taxes.sheet_due', { date: formatDate(tax.due_date) })}
            footer={can('taxes:write') && Number(tax.remaining) > 0 && Number(tax.amount) > 0 ? <Button className="flex-1" onClick={() => onPay(tax.id)}>{t('taxes.mark_paid')}</Button> : undefined}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={tax.amount} /></div>
                {state ? <StatusBadge tone={state.tone}>{t(state.label)}</StatusBadge> : null}
              </div>
              {Number(tax.credit_applied) > 0 ? <p className="mt-2 text-[12.5px] text-fg-muted">{t('taxes.credit', { amount: tax.credit_applied.replace('.', ',') })}</p> : null}
              {tax.frozen && diff !== 0 ? (
                <p className="mt-2 text-[12.5px] text-st-warning">{t(diff > 0 ? 'taxes.difference_over' : 'taxes.difference_owed', { amount: Math.abs(diff).toFixed(2).replace('.', ',') })}</p>
              ) : null}
            </DetailSection>
            <DetailSection icon={Calculator} title={t('taxes.sec_how')}><Calculation b={tax.breakdown} t={t} /></DetailSection>
            <DetailSection icon={Banknote} title={t('taxes.sec_payments')}>
              {tax.payments.length === 0 ? (
                <p className="text-[13px] text-fg-faint">{t('taxes.paid_none')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {tax.payments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 text-[13.5px]">
                      <span className="flex items-center gap-2"><DateText value={p.paid_on} /><StatusBadge tone="neutral">{t(`taxes.source.${p.source}` as MessageKey)}</StatusBadge></span>
                      <span className="flex items-center gap-1">
                        <Money amount={p.amount} />
                        {p.source === 'MANUAL' && can('taxes:write') ? (
                          <Button variant="ghost" size="icon-sm" aria-label={t('taxes.unmark')} onClick={() => setRemoving(p.id)}><Trash2 /></Button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </DetailSection>
            {tax.breakdown.kind === 'INCOME_TAX_ADVANCE' ? null : (
              <DetailSection icon={FileDown} title={t('taxes.sec_forms')}><FormDownloads spId={spId} obligationId={tax.id} form={form} /></DetailSection>
            )}
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('taxes.unmark_title')}
        description={t('taxes.unmark_body')}
        confirmLabel={t('taxes.unmark')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={unmark.isPending}
        onConfirm={() => removing && unmark.mutate(removing)}
      />
    </>
  );
}

export type { TaxDetail };
