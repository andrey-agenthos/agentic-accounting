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

export type OverviewSearch = ListSearch & FirmSearch & { month?: string | undefined };

export function OverviewPage({ search, onSearch }: { search: OverviewSearch; onSearch: (patch: Partial<OverviewSearch>) => void }) {
  const t = useT();
  const month = search.month ?? previousMonth();
  return (
    <>
      <ListView
        key={month}
        definition={overviewList}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listOverview(month, input)}
        queryScope={['firm', 'overview', month]}
        onOpenRow={(r) => onSearch({ sp: r.id, task: undefined })}
        actions={
          <>
            <MonthSelect value={month} onChange={(m) => onSearch({ month: m })} />
            <Button variant="primary" asChild>
              <Link to="/email-run" search={{ month }}><Mail />{t('overview.send_all')}</Link>
            </Button>
          </>
        }
      />
    </>
  );
}
