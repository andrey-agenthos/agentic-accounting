import type { FilingKind, OverviewIssue, OverviewRow, OverviewState } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Checkbox, CountBadge, Switch, Tooltip, toast, type StatusTone } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { setFiling } from '@/api';
import { errorText } from '@/shared/error-text';
import { useCan } from '../statements/use-role';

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

/** A filing checkbox in a row: toggles that one entrepreneur's month (business 6.2.1). */
export function FilingCheck({ row, kind }: { row: Pick<OverviewRow, 'id' | 'name' | 'tax_filed' | 'contributions_filed' | 'vat_filed'>; kind: FilingKind }) {
  const t = useT();
  const month = useContext(OverviewMonth);
  const save = useSetFiling();
  const can = useCan();
  const filed = kind === 'INCOME_TAX' ? row.tax_filed : kind === 'VAT' ? row.vat_filed : row.contributions_filed;
  const shown = save.isPending ? save.variables.filed : filed;
  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      <Checkbox
        checked={shown}
        disabled={!month || save.isPending || !can('obligations:write')}
        aria-label={`${t(kind === 'INCOME_TAX' ? 'overview.filed_tax' : kind === 'VAT' ? 'overview.filed_vat' : 'overview.filed_contributions')} · ${row.name}`}
        onCheckedChange={(v) => save.mutate({ month, spIds: [row.id], kind, filed: v === true })}
      />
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
