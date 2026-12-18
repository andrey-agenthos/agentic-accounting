import { DUE_SOON_DAYS, type FilingKind, type MonthTaskCode } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, toast } from '@sp/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchObligations, markObligationPaid, startEmailRun, unmarkObligationPaid } from '@/api';
import { UNDO_TOAST_MS } from '@/shared/config';
import { addDaysIso, todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import type { TaskKind } from '@/shared/firm-search';
import { useSetFiling } from '../overview/issues';
import { useCan } from '../statements/use-role';

/** What a task's button does (business 28.5.1): opens the place where it is resolved, resolves it in one click, or opens the panel. */
export type TaskResolution =
  | { how: 'open'; task: TaskKind }
  | { how: 'run'; permission: 'obligations:write' }
  | { how: 'panel' };

export const TASK_RESOLUTION: Record<MonthTaskCode, TaskResolution> = {
  missing_statement: { how: 'open', task: 'statement.upload' },
  open_lines: { how: 'open', task: 'lines' },
  missing_data: { how: 'open', task: 'sp.edit' },
  ready_to_send: { how: 'open', task: 'send' },
  send_failed: { how: 'open', task: 'send' },
  changed_after_send: { how: 'open', task: 'send' },
  obligations_due: { how: 'run', permission: 'obligations:write' },
  tax_unfiled: { how: 'run', permission: 'obligations:write' },
  contributions_unfiled: { how: 'run', permission: 'obligations:write' },
  vat_unfiled: { how: 'run', permission: 'obligations:write' },
  over_limit: { how: 'panel' },
};

/** The permission a member needs for the button of a task; without it the row has no button. */
export const TASK_PERMISSION: Record<MonthTaskCode, Parameters<ReturnType<typeof useCan>>[0] | undefined> = {
  missing_statement: 'statements:write', open_lines: 'review:read', missing_data: 'sps:write', ready_to_send: 'email_run:send', send_failed: 'email_run:send',
  changed_after_send: 'email_run:send', obligations_due: 'obligations:write', tax_unfiled: 'obligations:write',
  contributions_unfiled: 'obligations:write', vat_unfiled: 'obligations:write', over_limit: undefined,
};

export type FilingTask = 'tax_unfiled' | 'contributions_unfiled' | 'vat_unfiled';
export const FILING_KIND: Record<FilingTask, FilingKind> = { tax_unfiled: 'INCOME_TAX', contributions_unfiled: 'CONTRIBUTIONS', vat_unfiled: 'VAT' };
export const isFilingTask = (code: string): code is FilingTask => code in FILING_KIND;

/** Task row ids of the month source: `month:<code>:<sp>:<period>`. */
export const monthTaskId = (code: string, spId: string, period: string) => `month:${code}:${spId}:${period}`;

export type Undo = (() => Promise<void>) | void;

/** The one-click resolutions of tasks, for a row of the list, its bulk bar and the panel. Each returns the way back for the undo toast. */
export function useTaskRunners() {
  const filing = useSetFiling();
  const qc = useQueryClient();
  /** Marks the month's return filed for the entrepreneurs of the given `month:<code>:<sp>:<period>` ids; one call per month. */
  const markFiled = (code: FilingTask) => async (ids: readonly string[]): Promise<Undo> => {
    const byMonth = new Map<string, string[]>();
    for (const id of ids) {
      const [source, c, spId, month] = id.split(':');
      if (source !== 'month' || c !== code || !spId || !month) continue;
      byMonth.set(month, [...(byMonth.get(month) ?? []), spId]);
    }
    const kind = FILING_KIND[code];
    await Promise.all([...byMonth].map(([month, spIds]) => filing.mutateAsync({ month, spIds, kind, filed: true })));
    // The task exists only while the return is unfiled, so undoing is clearing the mark again.
    return async () => { await Promise.all([...byMonth].map(([month, spIds]) => filing.mutateAsync({ month, spIds, kind, filed: false }))); };
  };
  /** Pays every unpaid obligation that is late or due soon of each entrepreneur, in full, today. */
  const markPaid = async (spIds: readonly string[]): Promise<Undo> => {
    const today = todayIso();
    const limit = addDaysIso(today, DUE_SOON_DAYS);
    const paid: { spId: string; row: Awaited<ReturnType<typeof markObligationPaid>> }[] = [];
    try {
      await Promise.all(spIds.map(async (spId) => {
        const open = (await fetchObligations(spId)).filter((o) => (o.status === 'OPEN' || o.status === 'PAID_PARTLY') && o.due_date <= limit);
        for (const o of open) paid.push({ spId, row: await markObligationPaid(spId, o, today) });
      }));
    } finally { await qc.invalidateQueries({ queryKey: ['firm'] }); }
    return async () => {
      await Promise.all(paid.map(({ spId, row }) => unmarkObligationPaid(spId, row)));
      await qc.invalidateQueries({ queryKey: ['firm'] });
    };
  };
  /** Sends the month's obligations to the entrepreneurs (business 8): no way back. */
  const send = async (month: string, spIds: readonly string[]): Promise<Undo> => {
    await startEmailRun(month, [...spIds], false);
    await qc.invalidateQueries({ queryKey: ['firm'] });
  };
  /** Resolves one task in one click. */
  const run = (code: MonthTaskCode, spId: string, month: string): Promise<Undo> =>
    code === 'obligations_due' ? markPaid([spId]) : isFilingTask(code) ? markFiled(code)([monthTaskId(code, spId, month)]) : Promise.resolve();
  return { markFiled, markPaid, send, run };
}

/** The one button of a task; a one-click resolution offers the undo in its toast, like the bulk actions. Clicking it does not open the row. */
export function TaskButton({ label, onClick, run }: { label: string; onClick?: () => void; run?: () => Promise<Undo> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm" variant="secondary" disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        if (!run) return onClick?.();
        setBusy(true);
        run().then((undo) => {
          if (typeof undo !== 'function') return toast(t('bulk.done', { count: 1 }));
          toast(t('bulk.done', { count: 1 }), {
            duration: UNDO_TOAST_MS,
            action: { label: t('bulk.undo'), onClick: () => { void undo().then(() => toast(t('bulk.undone'))).catch(() => toast.error(t('bulk.undo_failed'))); } },
          });
        }).catch((err: unknown) => toast.error(errorText(t, err))).finally(() => setBusy(false));
      }}
    >
      {label}
    </Button>
  );
}
