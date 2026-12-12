import type { ActionItemRow, ObligationRow, OverviewIssue, OverviewRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Figure, Money, Sheet, SheetContent,
  StatusBadge, Switch, Tooltip, toast, type StatusTone,
} from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { AlertCircle, ArrowRight, Ban, Banknote, ChevronDown, FilePlus2, FileUp, Mail, Pencil, Receipt, Upload } from 'lucide-react';
import { fetchObligations, fetchOverviewRow, listActionItems, markObligationPaid, unmarkObligationPaid } from '@/api';
import { todayIso } from '@/shared/dates';
import { DetailSection } from '../shared/detail';
import { LimitBar } from '../overview/limit-bar';
import { FilingSwitch, OverviewMonth, STATE_TONE, issueLabel } from '../overview/issues';
import { ObligationFormsMenu } from '../forms/downloads';
import { OpenSpLink } from './open-sp-link';
import type { TaskKind } from '@/shared/firm-search';
import { ACTION_ITEMS_KEY } from '../attention/use-action-items';
import { useCan } from '../statements/use-role';
import { errorText } from '@/shared/error-text';

const OBLIGATION_TONE: Record<ObligationRow['status'], StatusTone> = { OPEN: 'warning', PAID: 'success', PAID_PARTLY: 'progress', WAIVED: 'neutral' };

/** Panel sections are tighter than the drawer default, so the whole month fits without scrolling. */
const TIGHT = 'py-2.5';

/** A small uppercase heading with the label of the switch column on its right (filings: "Prijavljeno", obligations: "Plaćeno"). */
function ColumnHead({ title, column, className }: { title: ReactNode; column: ReactNode; className?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${className ?? ''}`}>
      <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{title}</h3>
      <span className="w-20 text-center text-[12px] text-fg-muted">{column}</span>
    </div>
  );
}

/** One line of the filings and obligations block: what, optionally how much, then the switch in a fixed column. */
function SwitchLine({ children, amount, control }: { children: ReactNode; amount?: ReactNode; control: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-line py-1.5 text-[13.5px] last:border-b-0">
      <div className="min-w-0 flex-1">{children}</div>
      {amount !== undefined ? <div className="flex flex-none items-center gap-2">{amount}</div> : null}
      <div className="flex w-20 flex-none justify-center">{control}</div>
    </div>
  );
}

/**
 * One obligation of the month. The "Plaćeno" switch pays or unpays at once, with no confirmation: it is as easy to switch
 * back. A payment matched from a statement or a waived charge is undone elsewhere, so its switch is locked. The badge is
 * kept only for the states the switch cannot say (partly paid, waived).
 */
function ObligationLine({ spId, o, pending, onToggle, onPay, onWaive, showPeriod }: {
  spId: string; o: ObligationRow; pending: boolean; onToggle: (o: ObligationRow, paid: boolean) => void; onPay: (o: ObligationRow) => void;
  onWaive: (o: ObligationRow) => void; showPeriod?: boolean;
}) {
  const t = useT();
  const can = useCan();
  const paid = o.status === 'PAID' || o.status === 'WAIVED';
  const locked = o.status === 'WAIVED' || o.paid_via === 'STATEMENT';
  return (
    <SwitchLine
      amount={(
        <>
          {o.status === 'PAID_PARTLY' || o.status === 'WAIVED' ? <StatusBadge tone={OBLIGATION_TONE[o.status]}>{t(`obligation.status.${o.status}`)}</StatusBadge> : null}
          <ObligationFormsMenu spId={spId} obligation={o} />
          {(o.status === 'OPEN' || o.status === 'PAID_PARTLY') && can('obligations:write') ? (
            <Tooltip content={t('sp_panel.record_payment')}>
              <Button variant="ghost" size="icon-sm" aria-label={`${t('sp_panel.record_payment')} · ${t(`obligation.kind.${o.kind}`)} ${o.period}`} disabled={pending} onClick={() => onPay(o)}><Banknote /></Button>
            </Tooltip>
          ) : null}
          {o.kind === 'SERVICE_FEE' && (o.status === 'OPEN' || o.status === 'PAID_PARTLY') && can('obligations:manage') ? (
            <Tooltip content={t('sp_panel.waive')}>
              <Button variant="ghost" size="icon-sm" aria-label={`${t('sp_panel.waive')} · ${o.period}`} disabled={pending} onClick={() => onWaive(o)}><Ban /></Button>
            </Tooltip>
          ) : null}
          <Money amount={o.amount} />
        </>
      )}
      control={(
        <Switch
          checked={paid}
          disabled={locked || pending}
          aria-label={`${t('obligation.status.PAID')}: ${t(`obligation.kind.${o.kind}`)} ${o.period}`}
          onCheckedChange={(on) => onToggle(o, on)}
        />
      )}
    >
      {t(`obligation.kind.${o.kind}`)}{showPeriod ? <span className="text-[12px] text-fg-muted"> {o.period}</span> : null}{' '}
      <span className="text-[12px] text-fg-faint">· {t('obligation.due', { date: o.due_date })}</span>
      {o.days_late > 0 && !paid ? <span className="ml-1.5 text-[12px] text-st-danger">{t('obligation.late', { days: o.days_late })}</span> : null}
    </SwitchLine>
  );
}

/** A figure tile of the month (business 6.7.2): label over value, three to a row. */
function Stat({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-md bg-hover px-2.5 py-1.5">
      <div className="truncate text-[11.5px] text-fg-muted">{label}</div>
      <div className="truncate text-[13.5px] font-medium">{children}</div>
    </div>
  );
}

/** The one-step fix of an open item (business 6.7.2): a task over the panel. */
const FIX_TASK: Partial<Record<OverviewIssue['code'], TaskKind>> = {
  missing_statement: 'statement.upload', open_lines: 'lines', missing_data: 'sp.edit', no_contact: 'sp.edit', send_failed: 'send', changed_after_send: 'send',
};
const FIX_PERMISSION: Partial<Record<OverviewIssue['code'], Parameters<ReturnType<typeof useCan>>[0]>> = {
  missing_statement: 'statements:write', open_lines: 'review:read', missing_data: 'sps:write', no_contact: 'sps:write', send_failed: 'email_run:send',
  changed_after_send: 'email_run:send',
};

const FILING_CODES = new Set<OverviewIssue['code']>(['tax_unfiled', 'contributions_unfiled', 'vat_unfiled']);

/**
 * "Otvoreno za mjesec" (business 6.2.1, 6.7.2): why the month is not done, each item with its fix, then the entrepreneur's
 * other waiting items (other months, obligations due soon) as plain rows; or what comes next. The filing marks are the
 * switches below, so the two filing items are not listed here.
 */
function MonthIssues({ r, month, others, onOpenTask, onOpenItem, onPayEarliest }: {
  r: OverviewRow; month: string; others: readonly ActionItemRow[]; onOpenTask: (kind: TaskKind) => void; onOpenItem: (i: ActionItemRow) => void;
  /** Starts the payment of the oldest unpaid obligation, when there is one (the late obligations, 6.2.1). */
  onPayEarliest: (() => void) | undefined;
}) {
  const t = useT();
  const can = useCan();
  const listed = r.issues.filter((i) => !FILING_CODES.has(i.code));
  const fix = (i: OverviewIssue) => {
    if (i.code === 'late') {
      return onPayEarliest && can('obligations:write') ? <Button size="sm" variant="secondary" onClick={onPayEarliest}>{t('overview_issue.fix.late')}</Button> : null;
    }
    const perm = FIX_PERMISSION[i.code];
    if (perm && !can(perm)) return null;
    const task = FIX_TASK[i.code];
    if (!task) return null;
    const label = t(`overview_issue.fix.${i.code}` as MessageKey);
    return <Button size="sm" variant="secondary" onClick={() => onOpenTask(task)}>{i.code === 'open_lines' ? `${label} (${i.count})` : label}</Button>;
  };
  const next = r.state === 'ready' ? 'overview_next.ready' : r.state === 'notified' ? 'overview_next.notified' : r.state === 'done' ? 'overview_next.done' : null;
  if (listed.length === 0 && others.length === 0 && r.state === 'unfiled') return null;
  return (
    <DetailSection title={t('sp_panel.open_items', { month })} className={TIGHT}>
      {listed.map((i) => (
        <div key={i.code} className="flex items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
          <div className="flex min-w-0 items-start gap-2 text-[13.5px]">
            <AlertCircle className={i.severity === 'danger' ? 'mt-0.5 size-3.5 flex-none text-st-danger' : i.severity === 'warning' ? 'mt-0.5 size-3.5 flex-none text-st-warning' : 'mt-0.5 size-3.5 flex-none text-st-info'} />
            <span className="min-w-0">
              {issueLabel(t, i)}
              {i.blocks ? <span className="block text-[12px] text-fg-muted">{t('overview_issue.blocks')}</span> : null}
            </span>
          </div>
          <div className="flex-none">{fix(i)}</div>
        </div>
      ))}
      {others.map((i) => (
        <button
          key={i.id}
          type="button"
          className="flex w-full items-center gap-2 border-b border-line py-1.5 text-left text-[13.5px] last:border-b-0 hover:text-accent"
          onClick={() => onOpenItem(i)}
        >
          <AlertCircle className="size-3.5 flex-none text-fg-faint" />
          <span className="min-w-0 flex-1">{t(i.title_key as MessageKey, i.title_params)}</span><ArrowRight className="size-3.5 flex-none text-fg-faint" />
        </button>
      ))}
      {listed.length === 0 && others.length === 0 ? <p className="text-[13px] text-fg-muted">{next ? t(next) : t('overview_issue.none')}</p> : null}
      {r.state === 'ready' && listed.length === 0 && can('email_run:send') ? (
        <Button size="sm" variant="primary" className="mt-2" onClick={() => onOpenTask('send')}><Mail />{t('sp_panel.send')}</Button>
      ) : null}
    </DetailSection>
  );
}

/**
 * The entrepreneur's "Čeka vas" rows that the month block does not already show (business 6.7.2): lines, the limit and
 * this month's checks are there; what is left (obligations due soon, other months) is listed under them.
 */
function otherItems(items: readonly ActionItemRow[], r: OverviewRow, month: string): ActionItemRow[] {
  const codes = new Set(r.issues.map((i) => i.code));
  return items.filter((i) => {
    if (i.source === 'lines' || i.source === 'over_limit') return false;
    if ((i.source === 'month' || i.source === 'send_failed') && i.id.endsWith(`:${month}`)) return false;
    if (i.source === 'obligations_due' && codes.has('late')) return false;
    return true;
  });
}

/** The "Opcije" menu of the footer: what a member starts for this entrepreneur. Sending is last, after a separator. */
const OPTIONS: { kind: TaskKind; label: MessageKey; icon: typeof Mail; permission: Parameters<ReturnType<typeof useCan>>[0] }[] = [
  { kind: 'invoice.new', label: 'sp_panel.new_invoice', icon: FilePlus2, permission: 'invoices:write' },
  { kind: 'expense.new', label: 'sp_panel.new_expense', icon: Receipt, permission: 'expenses:write' },
  { kind: 'statement.upload', label: 'sp_panel.upload_statement', icon: Upload, permission: 'statements:write' },
  { kind: 'document.upload', label: 'sp_panel.upload_document', icon: FileUp, permission: 'documents:write' },
];

/**
 * The entrepreneur panel (business 6.7.2, tech 11.15): everything a member does for one entrepreneur without leaving the
 * firm page, laid out to fit without scrolling: summary, open items, filings and obligations with a switch each, the
 * month's figures, and the "Opcije" menu in the footer.
 */
export function SpPanel({ spId, month, onOpenTask, onClose }: {
  spId: string | undefined; month: string; onOpenTask: (kind: TaskKind, id?: string) => void; onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const can = useCan();
  const id = spId;
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', id], queryFn: () => fetchOverviewRow(id!, month), enabled: !!id });
  const obligations = useQuery({ queryKey: ['sp', id, 'obligations', month], queryFn: () => fetchObligations(id!, month), enabled: !!id });
  // Earlier months still unpaid (business 6.2): the same lines and switches as the month's own.
  const allObligations = useQuery({ queryKey: ['sp', id, 'obligations', 'all'], queryFn: () => fetchObligations(id!), enabled: !!id });
  const earlier = (allObligations.data ?? []).filter((o) => o.period < month && (o.status === 'OPEN' || o.status === 'PAID_PARTLY'));
  // The oldest unpaid obligation of any month: what a late or due-soon row (business 6.3.2, Rokovi) is about.
  const oldestUnpaid = [...(allObligations.data ?? [])].filter((o) => o.status === 'OPEN' || o.status === 'PAID_PARTLY').sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  const items = useQuery({ queryKey: [...ACTION_ITEMS_KEY, 'list', 'all'], queryFn: () => listActionItems({}), enabled: !!id && can('review:read') });
  const mine = (items.data?.items ?? []).filter((i) => i.sp_id === id);
  const toggle = useMutation({
    mutationFn: ({ o, paid }: { o: ObligationRow; paid: boolean }) => (paid ? markObligationPaid(id!, o, todayIso()) : unmarkObligationPaid(id!, o)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      void qc.invalidateQueries({ queryKey: ['sp', id] });
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const r = row.data;
  const others = r ? otherItems(mine, r, month) : [];
  /** In place (business 6.7): a task over the panel when the item names one; otherwise the place it is fixed. */
  const openItem = (i: ActionItemRow) => {
    const task = i.link.search['task'];
    if (task) return onOpenTask(task as TaskKind);
    if (i.source === 'send_failed') return onOpenTask('send');
    if (i.source === 'obligations_due') {
      if (oldestUnpaid && can('obligations:write')) onOpenTask('obligation.pay', oldestUnpaid.id);
      return;
    }
    void navigate({ to: i.link.to as '/', search: i.link.search as never });
  };
  const options = OPTIONS.filter((a) => can(a.permission));
  const canSend = can('email_run:send');
  const footer = r ? (
    <>
      <OpenSpLink spId={r.id} className="flex-1" />
      {options.length > 0 || canSend ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">{t('sp_panel.options')}<ChevronDown /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            {options.map((a) => (
              <DropdownMenuItem key={a.kind} onSelect={() => onOpenTask(a.kind)}><a.icon />{t(a.label)}</DropdownMenuItem>
            ))}
            {canSend ? (
              <>
                {options.length > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem onSelect={() => onOpenTask('send')}><Mail />{t('sp_panel.send')}</DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  ) : null;
  const edit = can('sps:write') ? (
    <Tooltip content={t('sp_panel.edit')}>
      <Button variant="ghost" size="icon-sm" aria-label={t('sp_panel.edit')} onClick={() => onOpenTask('sp.edit')}><Pencil /></Button>
    </Tooltip>
  ) : null;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      {r ? (
        <SheetContent title={r.name} description={r.owner} actions={edit} footer={footer}>
          <DetailSection className={TIGHT}>
            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[12px] text-fg-muted">{t('overview.col.total')}</div>
                <div className="text-[24px] font-semibold leading-tight"><Money amount={r.total_due} /></div>
              </div>
              <div className="min-w-0 max-w-[150px] flex-1 pb-1">
                <div className="text-[11.5px] text-fg-muted">{t('overview.col.limit')}</div>
                <LimitBar value={r.limit_percent} />
              </div>
              <div className="flex-none pb-1"><StatusBadge tone={STATE_TONE[r.state] ?? 'neutral'}>{t(`overview_state.${r.state}`)}</StatusBadge></div>
            </div>
          </DetailSection>
          <MonthIssues r={r} month={month} others={others} onOpenTask={(k) => onOpenTask(k)} onOpenItem={openItem} onPayEarliest={oldestUnpaid ? () => onOpenTask('obligation.pay', oldestUnpaid.id) : undefined} />
          <DetailSection className={TIGHT}>
            <ColumnHead title={t('overview.filing')} column={t('overview.filed')} />
            <OverviewMonth.Provider value={month}>
              <SwitchLine control={<FilingSwitch row={r} kind="INCOME_TAX" />}>{t('obligation.kind.INCOME_TAX')}</SwitchLine>
              <SwitchLine control={<FilingSwitch row={r} kind="CONTRIBUTIONS" />}>{t('obligation.kind.CONTRIBUTIONS')}</SwitchLine>
              {r.pdv_status === 'IN_PDV' ? <SwitchLine control={<FilingSwitch row={r} kind="VAT" />}>{t('obligation.kind.VAT')}</SwitchLine> : null}
            </OverviewMonth.Provider>
            <ColumnHead title={t('overview.detail_obligations')} column={t('obligation.status.PAID')} className="mt-3" />
            {obligations.data && obligations.data.length > 0 ? (
              obligations.data.map((o) => (
                <ObligationLine key={o.id} spId={r.id} o={o} pending={toggle.isPending && toggle.variables?.o.id === o.id} onToggle={(x, paid) => toggle.mutate({ o: x, paid })} onPay={(x) => onOpenTask('obligation.pay', x.id)} onWaive={(x) => onOpenTask('obligation.waive', x.id)} />
              ))
            ) : (
              <p className="py-1.5 text-[13px] text-fg-muted">{t('obligation.empty')}</p>
            )}
            {earlier.length > 0 ? (
              <>
                <ColumnHead title={t('overview.detail_arrears')} column={t('obligation.status.PAID')} className="mt-3" />
                {earlier.map((o) => (
                  <ObligationLine key={o.id} spId={r.id} o={o} showPeriod pending={toggle.isPending && toggle.variables?.o.id === o.id} onToggle={(x, paid) => toggle.mutate({ o: x, paid })} onPay={(x) => onOpenTask('obligation.pay', x.id)} onWaive={(x) => onOpenTask('obligation.waive', x.id)} />
                ))}
              </>
            ) : null}
          </DetailSection>
          <DetailSection className={TIGHT}>
            <div className="grid grid-cols-3 gap-1.5">
              <Stat label={t('overview.col.income')}><Money amount={r.income} tone="in" /></Stat>
              <Stat label={t('overview.col.expenses')}><Money amount={r.expenses} /></Stat>
              <Stat label={t('overview.detail_arrears')}><Money amount={r.arrears} /></Stat>
              <Stat label={t('overview.col.issued')}><Figure>{r.invoices_issued} / {r.invoices_paid}</Figure></Stat>
              <Stat label={t('overview.col.statements')}>
                {r.statements_through ? <Figure>{r.statements_through}</Figure> : <span className="text-st-danger">{t('overview.statements_missing')}</span>}
              </Stat>
              <Stat label={t('overview.detail_email')}>
                <span className={r.email_status === 'FAILED' ? 'text-st-danger' : r.email_status === 'SENT' ? '' : 'text-fg-muted'}>{t(`email_status.${r.email_status}`)}</span>
              </Stat>
            </div>
          </DetailSection>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}
