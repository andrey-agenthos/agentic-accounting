import { MONTH_STEPS, TASK_STEPS, isMonthTask, type ActionSeverity, type AtRisk, type MonthTaskCode, type ObligationRow, type TaskParams, type TaskStep } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Figure, Money, MonthSteps, Sheet, SheetContent,
  StatusBadge, Switch, Tooltip, toast, type StatusTone,
} from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatShortDate } from '@sp/domain';
import { useEffect, useRef, type ReactNode } from 'react';
import { Ban, Banknote, ChevronDown, FilePlus2, FileUp, Mail, Pencil, Receipt, RefreshCw, Upload } from 'lucide-react';
import { fetchObligations, fetchOverviewRow, markObligationPaid, unmarkObligationPaid } from '@/api';
import { todayIso } from '@/shared/dates';
import { DetailSection } from '../shared/detail';
import { LimitBar } from '../overview/limit-bar';
import { FilingSwitch, OverviewMonth, waitsForStatement } from '../overview/issues';
import { TASK_PERMISSION, TASK_RESOLUTION, TaskButton, useTaskRunners } from '../attention/task-actions';
import { NO_DUE, TaskDue } from '../attention/task-due';
import { useTaskText } from '../attention/task-text';
import { useMonthLabel } from '@/shared/month-select';
import { useStepHint } from './step-hint';
import { ObligationFormsMenu } from '../forms/downloads';
import { OpenSpLink } from './open-sp-link';
import type { TaskKind } from '@/shared/firm-search';
import { useCan } from '../statements/use-role';
import { useRecalculate } from '../overview/recalculate';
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

/** A task of the panel: a month task of the overview row, or a "Čeka vas" row of the entrepreneur that the overview does not carry. */
type PanelTask = { code: string; step: TaskStep; due: string | null; severity: ActionSeverity; count: number; params: TaskParams; at_risk?: AtRisk | null };

/**
 * The month's tasks under their step (business 28.5, R-28.10): the same sentence, deadline tone and button as the row of the
 * "Čeka vas" list, late first. The tracker above is the truth about the month; here is what to do. The focused task (the row the
 * member clicked) is scrolled into view and highlighted.
 */
function MonthTasks({ tasks, expectedUntil = null, month, spId, focus, onOpenTask, groupRefs }: {
  tasks: readonly PanelTask[]; /** The statement is on its way by email until this day (business R-30.9): one plain line under Priprema, not a task. */ expectedUntil?: string | null; month: string; spId: string; focus: string | undefined; onOpenTask: (kind: TaskKind) => void;
  groupRefs: React.MutableRefObject<Partial<Record<TaskStep, HTMLElement | null>>>;
}) {
  const t = useT();
  const can = useCan();
  const text = useTaskText();
  const monthLabel = useMonthLabel();
  const runners = useTaskRunners();
  const focusRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { focusRef.current?.scrollIntoView({ block: 'nearest' }); }, [focus, tasks.length]);
  const button = (task: PanelTask) => {
    if (!isMonthTask(task.code)) return null;
    const perm = TASK_PERMISSION[task.code];
    if (perm && !can(perm)) return null;
    const how = TASK_RESOLUTION[task.code];
    const label = text.action(task.code);
    if (how.how === 'panel') return <OpenSpLink spId={spId} label={label} size="sm" />;
    if (how.how === 'run') return <TaskButton label={label} run={() => runners.run(task.code as MonthTaskCode, spId, month)} />;
    return <TaskButton label={label} onClick={() => onOpenTask(how.task)} />;
  };
  const steps = TASK_STEPS.filter((s) => tasks.some((x) => x.step === s) || (s === 'prepare' && expectedUntil !== null));
  if (steps.length === 0) return <DetailSection className={TIGHT}><p className="text-[13px] text-fg-muted">{t('sp_panel.nothing_open')}</p></DetailSection>;
  return (
    <DetailSection className={TIGHT}>
      {steps.map((step) => (
        <div key={step} ref={(el) => { groupRefs.current[step] = el; }} className="mb-1.5 last:mb-0">
          <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-fg-faint">{t(`step.${step}` as MessageKey)}</h3>
          {step === 'prepare' && expectedUntil !== null ? (
            <div data-testid="statement-expected" className="flex items-center gap-2 border-b border-line py-1.5 last:border-b-0">
              <div className="min-w-0 flex-1 text-[13.5px] text-fg-muted">{t('sp_panel.statement_expected', { month: cap(monthLabel(month)), date: formatShortDate(expectedUntil) })}</div>
              {can('statements:write') ? <TaskButton label={text.action('missing_statement')} onClick={() => onOpenTask('statement.upload')} /> : null}
            </div>
          ) : null}
          {tasks.filter((x) => x.step === step).sort((a, b) => (a.due ?? NO_DUE).localeCompare(b.due ?? NO_DUE)).map((task) => (
            <div
              key={task.code}
              ref={task.code === focus ? focusRef : undefined}
              data-task={task.code}
              data-focused={task.code === focus ? 'true' : undefined}
              className={`flex items-center gap-2 border-b border-line py-1.5 last:border-b-0 ${task.code === focus ? '-mx-2 rounded-md bg-accent-soft px-2' : ''}`}
            >
              <div className="min-w-[7.75rem] flex-none whitespace-nowrap"><TaskDue due={task.due} severity={task.severity} atRisk={task.at_risk} /></div>
              <div className="min-w-0 flex-1 text-[13.5px]">{text.title(task, month)}</div>
              <div className="flex-none">{button(task)}</div>
            </div>
          ))}
        </div>
      ))}
    </DetailSection>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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
export function SpPanel({ spId, month, focus, onOpenTask, onClose }: {
  spId: string | undefined; month: string; focus?: string | undefined; onOpenTask: (kind: TaskKind, id?: string) => void; onClose: () => void;
}) {
  const t = useT();
  const monthLabel = useMonthLabel();
  const stepHint = useStepHint();
  const qc = useQueryClient();
  const groupRefs = useRef<Partial<Record<TaskStep, HTMLElement | null>>>({});
  const can = useCan();
  const recalculate = useRecalculate(month);
  const id = spId;
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', id], queryFn: () => fetchOverviewRow(id!, month), enabled: !!id });
  const obligations = useQuery({ queryKey: ['sp', id, 'obligations', month], queryFn: () => fetchObligations(id!, month), enabled: !!id });
  // Earlier months still unpaid (business 6.2): the same lines and switches as the month's own.
  const allObligations = useQuery({ queryKey: ['sp', id, 'obligations', 'all'], queryFn: () => fetchObligations(id!), enabled: !!id });
  const earlier = (allObligations.data ?? []).filter((o) => o.period < month && (o.status === 'OPEN' || o.status === 'PAID_PARTLY'));
  const toggle = useMutation({
    mutationFn: ({ o, paid }: { o: ObligationRow; paid: boolean }) => (paid ? markObligationPaid(id!, o, todayIso()) : unmarkObligationPaid(id!, o)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['firm'] });
      void qc.invalidateQueries({ queryKey: ['sp', id] });
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const r = row.data;
  // The month's tasks, as the overview row carries them.
  const tasks: PanelTask[] = r ? r.issues.map((i) => ({ code: i.code, step: i.step, due: i.due, severity: i.severity, count: i.count, params: i.params, at_risk: i.at_risk })) : [];
  const notice = tasks.filter((x) => x.step === 'limit');
  const monthTasks = tasks.filter((x) => x.step !== 'limit');
  const steps = r ? MONTH_STEPS.map((key, i) => ({
    key, label: t(`step.${key}` as MessageKey), state: r.steps[key].state, stateLabel: t(key === 'prepare' && waitsForStatement(r) ? 'month_step_state.waiting_statement' : (`month_step_state.${r.steps[key].state}` as MessageKey)), count: r.steps[key].count,
    index: i + 1, hint: stepHint(key, r.steps[key], r),
    description: t((key === 'file' && r.pdv_status === 'IN_PDV' ? 'step.file.description_vat' : `step.${key}.description`) as MessageKey),
  })) : [];
  const monthHeading = t('month_steps.heading', { month: monthLabel(month) });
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
            </div>
            <MonthSteps className="mt-2" label={t('month_steps.label')} heading={monthHeading} steps={steps} onSelect={(key) => groupRefs.current[key]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} />
          </DetailSection>
          <OverviewMonth.Provider value={month}>
            {notice.length > 0 ? <MonthTasks tasks={notice} month={month} spId={r.id} focus={focus} onOpenTask={(k) => onOpenTask(k)} groupRefs={groupRefs} /> : null}
            <MonthTasks tasks={monthTasks} expectedUntil={r.statement_expected_until} month={month} spId={r.id} focus={focus} onOpenTask={(k) => onOpenTask(k)} groupRefs={groupRefs} />
          </OverviewMonth.Provider>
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
            {can('obligations:write') ? (
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => void recalculate([r.id]).catch(() => undefined)}><RefreshCw />{t('obligation.recalculate')}</Button>
            ) : null}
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
