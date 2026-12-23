import { useT } from '@sp/messages/react';
import { ListTabs, ListView } from '@sp/ui';
import type { ReactNode } from 'react';
import { listOverview } from '@/api';
import { dayOf, previousMonth } from '@/shared/dates';
import { toListState, toSearchPatch } from '@/shared/list-search';
import { useActionSummary, waitingEntrepreneurCounts } from '../attention/use-action-items';
import { FirmTransactionsPage, type FirmTransactionsSearch } from '../firm-transactions/firm-transactions-page';
import { useFirmLayer } from '../sp-panel/use-firm-layer';
import { WAITING_LINES_FILTER, WAITING_PAYMENTS_FILTER, WAITING_TABS, waitingLineList, waitingPaymentList, waitingTab, type WaitingTab } from './definition';

type Props = { search: FirmTransactionsSearch; onSearch: (patch: Partial<FirmTransactionsSearch>) => void };

/** "Uplate" (business R-30.14): notified entrepreneurs of the working month whose payment is not due soon. A row opens the panel. */
function Payments({ search, onSearch, tabs }: Props & { tabs: ReactNode }) {
  const layer = useFirmLayer();
  const month = previousMonth();
  return (
    <ListView
      definition={waitingPaymentList}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      tabs={tabs}
      queryScope={['firm', 'overview', month, 'waiting-payments']}
      fetchPage={async (input) => {
        const page = await listOverview(month, { ...input, filter: { and: [...(input.filter?.and ?? []), ...WAITING_PAYMENTS_FILTER.and] } });
        return { ...page, items: page.items.map((r) => ({ ...r, pay_due: r.steps.pay.due, email_sent_at: r.email_sent_at ? dayOf(r.email_sent_at) : null })) };
      }}
      onOpenRow={(r) => layer.openPanel(r.id)}
    />
  );
}

/** "Čeka preduzetnika" (business 30.5): what waits for the entrepreneur, in two tabs; the first with rows opens. The counts are plain, it is not the member's move. */
export function WaitingEntrepreneurPage({ search, onSearch }: Props) {
  const t = useT();
  const summary = useActionSummary();
  if (!summary.data) return null;
  const counts = waitingEntrepreneurCounts(summary.data);
  const tab = waitingTab(search.tab, counts);
  const tabs = (
    <ListTabs
      value={tab}
      onValueChange={(v) => onSearch({ ...toSearchPatch({ tab: v, chips: [], q: '' }), item: undefined, sp: undefined })}
      tabs={WAITING_TABS.map((x: WaitingTab) => ({ value: x, label: t(`waiting_entrepreneur.tab.${x}`), count: counts[x], tone: 'muted' as const }))}
    />
  );
  // The tab is the page's own; the list must not take it for a status tab.
  const listSearch = { ...search, tab: undefined };
  if (tab === 'lines') return <FirmTransactionsPage key={tab} search={listSearch} onSearch={onSearch} mounted={{ tabs, definition: waitingLineList, filter: WAITING_LINES_FILTER, asked: true }} />;
  return <Payments key={tab} search={listSearch} onSearch={onSearch} tabs={tabs} />;
}
