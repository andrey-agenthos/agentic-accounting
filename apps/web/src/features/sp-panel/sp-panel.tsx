import { ApiError } from '@sp/api-client';
import type { ObligationRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Figure, Money, Sheet, SheetContent, StatusBadge, toast, type StatusTone } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, FilePlus2, FileUp, Mail, Receipt, Upload, UserPen } from 'lucide-react';
import { fetchObligations, fetchOverviewRow, listActionItems, markObligationPaid } from '@/api';
import { todayIso } from '@/shared/dates';
import { DetailRow, DetailSection } from '../shared/detail';
import { LimitBar } from '../overview/limit-bar';
import { OpenSpLink } from './open-sp-link';
import type { TaskKind } from '@/shared/firm-search';
import { ACTION_ITEMS_KEY } from '../attention/use-action-items';
import { useCan } from '../statements/use-role';
import { errorText } from '@/shared/error-text';

const STATE_TONE: Record<string, StatusTone> = { ready: 'success', review: 'warning', missing_statement: 'danger', emailed: 'sent' };
const OBLIGATION_TONE: Record<ObligationRow['status'], StatusTone> = { OPEN: 'warning', PAID: 'success', PAID_PARTLY: 'progress', WAIVED: 'neutral' };

function ObligationLine({ o, onPay }: { o: ObligationRow; onPay: (o: ObligationRow) => void }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13.5px]">{t(`obligation.kind.${o.kind}`)} <span className="text-fg-faint">· {o.period}</span></div>
        <div className="text-[12px] text-fg-muted">
          {t('obligation.due', { date: o.due_date })}
          {o.days_late > 0 ? <span className="ml-2 text-st-danger">{t('obligation.late', { days: o.days_late })}</span> : null}
        </div>
      </div>
      <div className="flex flex-none items-center gap-2">
        <div className="text-right">
          <Money amount={o.amount} />
          <div><StatusBadge tone={OBLIGATION_TONE[o.status]}>{t(`obligation.status.${o.status}`)}</StatusBadge></div>
        </div>
        {o.status === 'OPEN' || o.status === 'PAID_PARTLY' ? <Button size="sm" variant="secondary" onClick={() => onPay(o)}>{t('obligation.mark_paid')}</Button> : null}
      </div>
    </div>
  );
}

const ACTIONS: { kind: TaskKind; label: MessageKey; icon: typeof Mail; permission: Parameters<ReturnType<typeof useCan>>[0] }[] = [
  { kind: 'invoice.new', label: 'sp_panel.new_invoice', icon: FilePlus2, permission: 'invoices:write' },
  { kind: 'expense.new', label: 'sp_panel.new_expense', icon: Receipt, permission: 'expenses:write' },
  { kind: 'statement.upload', label: 'sp_panel.upload_statement', icon: Upload, permission: 'statements:write' },
  { kind: 'document.upload', label: 'sp_panel.upload_document', icon: FileUp, permission: 'documents:write' },
  { kind: 'send', label: 'sp_panel.send', icon: Mail, permission: 'email_run:send' },
  { kind: 'sp.edit', label: 'sp_panel.edit', icon: UserPen, permission: 'sps:write' },
];

/**
 * The entrepreneur panel (business 6.7.2): everything a member does for one entrepreneur without leaving the firm page.
 * `payId` is the obligation of `?task=obligation:<id>`; the task opens the "mark paid" confirmation over the panel.
 */
export function SpPanel({ spId, month, payId, onOpenTask, onPayId, onClose }: {
  spId: string | undefined; month: string; payId: string | undefined;
  onOpenTask: (kind: TaskKind, id?: string) => void; onPayId: (id: string | undefined) => void; onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const can = useCan();
  const id = spId;
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', id], queryFn: () => fetchOverviewRow(id!, month), enabled: !!id });
  const obligations = useQuery({ queryKey: ['sp', id, 'obligations', month], queryFn: () => fetchObligations(id!, month), enabled: !!id });
  const items = useQuery({ queryKey: [...ACTION_ITEMS_KEY, 'list', 'all'], queryFn: () => listActionItems({}), enabled: !!id && can('review:read') });
  const mine = (items.data?.items ?? []).filter((i) => i.sp_id === id);
  const paying = obligations.data?.find((o) => o.id === payId) ?? null;
  const pay = useMutation({
    mutationFn: (o: ObligationRow) => markObligationPaid(id!, o, todayIso()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      void qc.invalidateQueries({ queryKey: ['sp', id] });
      toast.success(t('invoices.paid_recorded'));
      onPayId(undefined);
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const r = row.data;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {r ? (
        <SheetContent title={r.name} description={r.owner} footer={<OpenSpLink spId={r.id} className="flex-1" />}>
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[12px] text-fg-muted">{t('overview.col.total')}</div>
                <div className="text-[28px] font-semibold leading-tight"><Money amount={r.total_due} /></div>
              </div>
              <StatusBadge tone={STATE_TONE[r.state] ?? 'neutral'}>{t(`overview_state.${r.state}`)}</StatusBadge>
            </div>
            {r.review_count > 0 ? (
              <div className="mt-2 flex items-center justify-between gap-3 text-[13px]">
                <span className="text-st-warning">{t('overview.detail_review', { count: r.review_count })}</span>
                <button type="button" onClick={() => onOpenTask('lines')} className="flex flex-none items-center gap-1 font-medium text-fg-muted hover:text-fg">
                  {t('overview.detail_resolve')}<ArrowRight className="size-3.5" />
                </button>
              </div>
            ) : null}
            {r.changed_after_send ? <p className="mt-2 text-[13px] text-st-warning">{t('overview.changed_after_send')}</p> : null}
          </DetailSection>
          <DetailSection title={t('sp_panel.actions')}>
            <div className="grid grid-cols-2 gap-2">
              {ACTIONS.filter((a) => can(a.permission)).map((a) => (
                <Button key={a.kind} variant="secondary" size="sm" className="justify-start" onClick={() => onOpenTask(a.kind)}><a.icon />{t(a.label)}</Button>
              ))}
            </div>
          </DetailSection>
          <DetailSection title={t('sp_panel.items')}>
            {mine.length > 0 ? (
              mine.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-3 border-b border-line py-2 text-left text-[13.5px] last:border-b-0 hover:text-accent"
                  onClick={() => void navigate({ to: i.link.to as '/', search: i.link.search as never })}
                >
                  <span className="min-w-0">{t(i.title_key as MessageKey, i.title_params)}</span><ArrowRight className="size-3.5 flex-none text-fg-faint" />
                </button>
              ))
            ) : (
              <p className="text-[13px] text-fg-muted">{t('sp_panel.no_items')}</p>
            )}
          </DetailSection>
          <DetailSection title={t('overview.detail_breakdown')}>
            <dl>
              <DetailRow label={t('overview.col.income')}><Money amount={r.income} tone="in" /></DetailRow>
              <DetailRow label={t('overview.col.expenses')}><Money amount={r.expenses} /></DetailRow>
              <DetailRow label={t('overview.col.issued')}><Figure>{r.invoices_issued} / {r.invoices_paid}</Figure></DetailRow>
              <DetailRow label={t('overview.detail_arrears')}><Money amount={r.arrears} /></DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('overview.detail_obligations')}>
            {obligations.data && obligations.data.length > 0 ? (
              obligations.data.map((o) => <ObligationLine key={o.id} o={o} onPay={(x) => onPayId(x.id)} />)
            ) : (
              <p className="text-[13px] text-fg-muted">{t('obligation.empty')}</p>
            )}
          </DetailSection>
          <DetailSection title={t('overview.detail_statements')}>
            <dl>
              <DetailRow label={t('overview.col.statements')}>
                {r.statements_through ? <span>{t('overview.statements_to', { date: r.statements_through })}</span> : <span className="text-st-danger">{t('overview.statements_missing')}</span>}
              </DetailRow>
              <DetailRow label={t('overview.detail_email')}>
                <StatusBadge tone={r.email_status === 'SENT' ? 'sent' : r.email_status === 'FAILED' ? 'danger' : 'neutral'}>{t(`email_status.${r.email_status}`)}</StatusBadge>
                {r.email_sent_at ? <DateText value={r.email_sent_at} /> : null}
              </DetailRow>
            </dl>
          </DetailSection>
          <DetailSection title={t('overview.col.limit')}>
            <LimitBar value={r.limit_percent} />
          </DetailSection>
          <ConfirmDialog
            open={!!paying}
            onOpenChange={(o) => !o && onPayId(undefined)}
            title={t('obligation.mark_paid')}
            description={paying ? (
              <>{t(`obligation.kind.${paying.kind}`)} · {paying.period}: <Money amount={paying.remaining} /></>
            ) : null}
            confirmLabel={t('obligation.mark_paid')}
            cancelLabel={t('common.cancel')}
            pending={pay.isPending}
            onConfirm={() => paying && pay.mutate(paying)}
          />
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
