import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { Mail } from 'lucide-react';
import { listOverview } from '@/api';
import { previousMonth } from '@/shared/dates';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import type { FirmSearch } from '@/shared/firm-search';
import { MonthSelect } from '@/shared/month-select';
import { overviewList } from './definition';
import { OverviewMonth, useSetFiling } from './issues';
import { useCan } from '../statements/use-role';

export type OverviewSearch = ListSearch & FirmSearch & { month?: string | undefined };

export function OverviewPage({ search, onSearch }: { search: OverviewSearch; onSearch: (patch: Partial<OverviewSearch>) => void }) {
  const t = useT();
  const month = search.month ?? previousMonth();
  const filing = useSetFiling();
  const can = useCan();
  /** Bulk "filed" for the selected entrepreneurs' month (business 6.2.1); already filed ones are left as they are. */
  const markFiled = (kind: 'INCOME_TAX' | 'CONTRIBUTIONS' | 'VAT') => async (ids: readonly string[]) => {
    await filing.mutateAsync({ month, spIds: [...ids], kind, filed: true });
  };
  const definition = {
    ...overviewList,
    bulkActions: !can('obligations:write') ? [] : [
      { key: 'tax_filed', label: 'overview.bulk_tax_filed' as const, run: markFiled('INCOME_TAX') },
      { key: 'contributions_filed', label: 'overview.bulk_contributions_filed' as const, run: markFiled('CONTRIBUTIONS') },
      { key: 'vat_filed', label: 'overview.bulk_vat_filed' as const, run: markFiled('VAT') },
    ],
  };
  return (
    <OverviewMonth.Provider value={month}>
      <ListView
        key={month}
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listOverview(month, input)}
        queryScope={['firm', 'overview', month]}
        onOpenRow={(r) => onSearch({ sp: r.id, task: undefined })}
        actions={
          <>
            <MonthSelect value={month} onChange={(m) => onSearch({ month: m })} />
            <Button variant="primary" asChild>
              <Link to="/monthly-obligations" search={{ month }}><Mail />{t('overview.send_all')}</Link>
            </Button>
          </>
        }
      />
    </OverviewMonth.Provider>
  );
}
