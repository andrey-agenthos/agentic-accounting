import { ListView, type GridColumn, type ListDefinition } from '@sp/ui';
import type { ReactNode } from 'react';
import { listOverview } from '@/api';
import { previousMonth } from '@/shared/dates';
import type { FirmSearch } from '@/shared/firm-search';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { useMonthLabel } from '@/shared/month-select';
import { TASK_PERMISSION, TaskButton } from '../attention/task-actions';
import { useTaskText } from '../attention/task-text';
import { useFirmLayer } from '../sp-panel/use-firm-layer';
import { useCan } from '../statements/use-role';
import { WAITING_STATEMENT_FILTER, waitingStatementList, type WaitingStatementRow } from './definition';

export type WaitingStatementSearch = ListSearch & FirmSearch;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Čeka izvod" (business 30.4): the working month's statements that arrive by email on their own. A row opens the panel, its button the upload. */
export function WaitingStatementPage({ search, onSearch }: { search: WaitingStatementSearch; onSearch: (patch: Partial<WaitingStatementSearch>) => void }) {
  const layer = useFirmLayer();
  const can = useCan();
  const text = useTaskText();
  const monthLabel = useMonthLabel();
  const month = previousMonth();
  const permission = TASK_PERMISSION.missing_statement;
  const upload = (row: WaitingStatementRow): ReactNode =>
    permission && !can(permission) ? null : <TaskButton label={text.action('missing_statement')} onClick={() => layer.openTask(row.id, 'statement.upload')} />;
  const actionColumn: GridColumn<WaitingStatementRow> = {
    key: 'action', header: 'attention.col.action', type: 'custom', width: { default: 170, min: 150 }, pinned: 'right', render: upload, text: () => '',
  };
  const definition: ListDefinition<WaitingStatementRow> = {
    ...waitingStatementList,
    columns: [...waitingStatementList.columns, actionColumn],
    card: { ...waitingStatementList.card, action: upload },
  };
  return (
    <ListView
      definition={definition}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      queryScope={['firm', 'overview', month, 'waiting-statement']}
      fetchPage={async (input) => {
        const page = await listOverview(month, { ...input, filter: { and: [...(input.filter?.and ?? []), ...WAITING_STATEMENT_FILTER.and] } });
        return { ...page, items: page.items.map((r) => ({ ...r, month_label: cap(monthLabel(month)) })) };
      }}
      onOpenRow={(r) => layer.openPanel(r.id)}
    />
  );
}
