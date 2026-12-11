import type { FilingKind, OverviewIssue, OverviewRow, OverviewState } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Checkbox, CountBadge, Switch, Tooltip, toast, type StatusTone } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { setFiling } from '@/api';
import { errorText } from '@/shared/error-text';
import { useCan } from '../statements/use-role';
import { payMonthObligation, unpayMonthObligation } from './payment';

/** The month of the page that shows the overview rows (the overview's month selector, the panel's month). */
export const OverviewMonth = createContext<string>('');

/** Tone of the month's state (business 6.2.1). One table for the list, the card and the panel. */
export const STATE_TONE: Record<OverviewState, StatusTone> = {
  blocked: 'danger', ready: 'info', late: 'danger', notified: 'sent', unfiled: 'warning', done: 'success',
};

/** The worst severity open, as a status tone; `muted` when nothing is open. */
export function issueTone(issues: readonly OverviewIssue[]): StatusTone {
  if (issues.some((i) => i.severity === 'danger')) return 'danger';
  if (issues.some((i) => i.severity === 'warning')) return 'warning';
  return issues.length > 0 ? 'info' : 'muted';
}

export const issueLabel = (t: ReturnType<typeof useT>, i: OverviewIssue) => t(`overview_issue.${i.code}` as MessageKey, { count: i.count });

/** The "Otvoreno" cell: units open for the member, worst tone; the full list on hover (business 6.2.1). */
export function IssueCount({ row }: { row: Pick<OverviewRow, 'issues' | 'open_count'> }) {
  const t = useT();
  if (row.issues.length === 0) return <span className="text-fg-faint">–</span>;
  return (
    <Tooltip
      content={(
        <ul className="space-y-0.5">
          {row.issues.map((i) => (
            <li key={i.code}>{issueLabel(t, i)}{i.blocks ? <span className="opacity-70"> · {t('overview_issue.blocks')}</span> : null}</li>
          ))}
        </ul>
      )}
    >
      <span className="inline-flex" tabIndex={0}><CountBadge tone={issueTone(row.issues)}>{row.open_count > 0 ? row.open_count : row.issues.length}</CountBadge></span>
    </Tooltip>
  );
}

/** Saves a filing mark and refreshes every firm view (overview, panel, "Čeka vas"). */
export function useSetFiling() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { month: string; spIds: string[]; kind: FilingKind; filed: boolean }) => setFiling(v.month, v.spIds, v.kind, v.filed),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['firm'] }),
    onError: (e) => toast.error(errorText(t, e)),
  });
}

/** Pays or unpays the month's obligation of one kind; paying also marks the return filed (paid implies filed). */
export function useSetPaid() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { month: string; spId: string; kind: FilingKind; paid: boolean; filed: boolean }) => {
      if (v.paid) {
        await payMonthObligation(v.spId, v.month, v.kind);
        if (!v.filed) await setFiling(v.month, [v.spId], v.kind, true);
      } else await unpayMonthObligation(v.spId, v.month, v.kind);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['firm'] }),
    onError: (e) => toast.error(errorText(t, e)),
  });
}

/** Whether the month's obligation of a kind is paid; `null` when there is nothing to pay. */
export const isPaid = (row: Pick<OverviewRow, 'income_tax_status' | 'contributions_status' | 'vat_status'>, kind: FilingKind): boolean | null => {
  const status = kind === 'INCOME_TAX' ? row.income_tax_status : kind === 'VAT' ? row.vat_status : row.contributions_status;
  return status === null || status === 'WAIVED' ? null : status === 'PAID';
};

/**
 * The "Porez" / "Doprinosi" / "PDV" cell (business 6.2.1): two ticks, filed then paid, joined by a line. Paying implies filing, so
 * un-filing a paid one is not offered; one click on the second tick does both steps.
 */
export function FilingStepper({ row, kind }: { row: OverviewRow; kind: FilingKind }) {
  const t = useT();
  const month = useContext(OverviewMonth);
  const filing = useSetFiling();
  const paying = useSetPaid();
  const can = useCan();
  const filed = kind === 'INCOME_TAX' ? row.tax_filed : kind === 'VAT' ? row.vat_filed : row.contributions_filed;
  const paid = isPaid(row, kind);
  const busy = filing.isPending || paying.isPending;
  const shownPaid = paying.isPending ? paying.variables.paid : paid === true;
  const shownFiled = shownPaid || (filing.isPending ? filing.variables.filed : filed);
  const label = t(kind === 'INCOME_TAX' ? 'overview.col.tax' : kind === 'VAT' ? 'overview.col.vat' : 'overview.col.contributions');
  const off = !month || busy || !can('obligations:write');
  return (
    <span className="inline-flex items-center" onClick={(e) => e.stopPropagation()}>
      <Tooltip content={t('overview.step_filed')}>
        <span className="inline-flex">
          <Checkbox
            checked={shownFiled}
            disabled={off || shownPaid}
            aria-label={`${t('overview.step_filed')} · ${label} · ${row.name}`}
            onCheckedChange={(v) => filing.mutate({ month, spIds: [row.id], kind, filed: v === true })}
          />
        </span>
      </Tooltip>
      <span aria-hidden className={`h-0.5 w-3 ${shownPaid ? 'bg-st-success' : shownFiled ? 'bg-accent' : 'bg-line-strong'}`} />
      <Tooltip content={paid === null ? t('overview.step_nothing_to_pay') : t('overview.step_paid')}>
        <span className="inline-flex">
          <Checkbox
            className="data-[state=checked]:border-st-success data-[state=checked]:bg-st-success"
            checked={shownPaid}
            disabled={off || paid === null}
            aria-label={`${t('overview.step_paid')} · ${label} · ${row.name}`}
            onCheckedChange={(v) => paying.mutate({ month, spId: row.id, kind, paid: v === true, filed })}
          />
        </span>
      </Tooltip>
    </span>
  );
}

/** The panel's form of a filing mark (business 6.2.1): a switch in the "Prijavljeno" column, like the obligations' "Plaćeno". */
export function FilingSwitch({ row, kind }: { row: Pick<OverviewRow, 'id' | 'name' | 'tax_filed' | 'contributions_filed' | 'vat_filed'>; kind: FilingKind }) {
  const t = useT();
  const month = useContext(OverviewMonth);
  const save = useSetFiling();
  const can = useCan();
  const filed = kind === 'INCOME_TAX' ? row.tax_filed : kind === 'VAT' ? row.vat_filed : row.contributions_filed;
  const shown = save.isPending ? save.variables.filed : filed;
  return (
    <Switch
      checked={shown}
      disabled={!month || save.isPending || !can('obligations:write')}
      aria-label={`${t(kind === 'INCOME_TAX' ? 'overview.filed_tax' : kind === 'VAT' ? 'overview.filed_vat' : 'overview.filed_contributions')} · ${row.name}`}
      onCheckedChange={(v) => save.mutate({ month, spIds: [row.id], kind, filed: v })}
    />
  );
}
