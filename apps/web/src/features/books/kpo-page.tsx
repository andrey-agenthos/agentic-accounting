import type { KpoRow, KpoSummary } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListTabs, ListView, Money, StatStrip, StatTile, type ListDefinition } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { History, Plus, Scale } from 'lucide-react';
import { useMemo } from 'react';
import { fetchKpoSummary, listKpo } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { SupplierInvoiceDialog } from '../pdv/supplier-invoice-dialog';
import { KpoOpeningDialog } from './kpo-opening-dialog';
import { BookPdfButton, YearSelect, inPeriod, thisYear, type BookSearch } from './shared';

const KINDS = {
  DOCUMENT: { label: 'kpo.kind.document', tone: 'neutral' }, PAYMENT: { label: 'kpo.kind.payment', tone: 'success' },
  WRITE_OFF: { label: 'kpo.kind.write_off', tone: 'warning' }, OPENING: { label: 'kpo.kind.opening', tone: 'info' },
} as const;

/** The page's URL state: year, tab, and the open "Početno stanje" dialog. */
export type KpoSearch = BookSearch & { opening?: boolean | undefined };
const money = (key: string, header: 'kpo.col.amount' | 'kpo.col.paid' | 'kpo.col.open_after' | 'kpo.col.open_total' | 'kpo.col.net' | 'kpo.col.vat', aggregate = true) =>
  ({ key, header, type: 'money' as const, width: { default: 130, min: 100 }, sortable: true, align: 'end' as const, ...(aggregate ? { aggregate: 'sum' as const } : {}) });

export const kpoList = (payables: boolean): ListDefinition<KpoRow> => ({
  tableKey: payables ? 'kpo-payables' : 'kpo-receivables',
  title: 'kpo.title',
  icon: Scale,
  countLabel: 'kpo.count',
  searchPlaceholder: 'kpo.search',
  emptyTitle: 'kpo.empty_title',
  emptyBody: payables ? 'kpo.empty_payables' : 'kpo.empty_receivables',
  defaultSort: [{ field: 'date', direction: 'asc' }],
  columns: [
    { key: 'date', header: 'kpo.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true, pinned: 'left' },
    { key: 'document_number', header: 'kpo.col.document', type: 'code', width: { default: 130, min: 90 }, sortable: true },
    { key: 'party', header: payables ? 'kpo.col.supplier' : 'kpo.col.customer', type: 'text', width: { default: 220, min: 140 }, sortable: true },
    { key: 'kind', header: 'kpo.col.kind', type: 'status', width: { default: 120, min: 100 }, statuses: KINDS },
    { ...money('net', 'kpo.col.net'), hidden: true },
    { ...money('vat', 'kpo.col.vat'), hidden: true },
    money('amount', 'kpo.col.amount'),
    { key: 'statement_number', header: 'kpo.col.statement', type: 'code', width: { default: 110, min: 80 }, hidden: true },
    money('paid', 'kpo.col.paid'),
    money('open_after', 'kpo.col.open_after', false),
    money('open_total', 'kpo.col.open_total', false),
    { key: 'book_number', header: payables ? 'kpo.col.kr_number' : 'kpo.col.kpr_number', type: 'number', width: { default: 100, min: 80 }, align: 'end' },
  ],
  filterFields: [
    { key: 'date', label: 'kpo.col.date', editor: 'date_range' },
    { key: 'party', label: payables ? 'kpo.col.supplier' : 'kpo.col.customer', editor: 'text' },
    { key: 'kind', label: 'kpo.col.kind', editor: 'multi_select', options: Object.entries(KINDS).map(([value, s]) => ({ value, label: s.label })) },
  ],
  card: { title: 'party', subtitle: 'date', amount: 'open_after', badge: 'kind', meta: ['document_number', 'open_total'] },
});

function Summary({ s }: { s: KpoSummary['receivables'] }) {
  const t = useT();
  return (
    <StatStrip>
      <StatTile tone="neutral" label={t('kpo.brought')} value={<Money amount={s.brought} />} />
      <StatTile tone="neutral" label={t('kpo.documents')} value={<Money amount={s.documents} />} />
      <StatTile tone="success" label={t('kpo.payments')} value={<Money amount={s.payments} />} />
      <StatTile tone={Number(s.carried) > 0 ? 'warning' : 'neutral'} label={t('kpo.carried')} value={<Money amount={s.carried} />} />
    </StatStrip>
  );
}

/** Knjiga potraživanja i obaveza (business 26.7): receivables and payables, two tabs of one page. */
export function KpoPage({ spId, search, onSearch }: { spId: string; search: ListSearch & KpoSearch; onSearch: (p: Partial<ListSearch & KpoSearch>) => void }) {
  const t = useT();
  const year = search.year ?? thisYear();
  const payables = search.tab === 'payables';
  const { data: summary } = useQuery({ queryKey: ['sp', spId, 'kpo-summary', year], queryFn: () => fetchKpoSummary(spId, year) });
  const definition = useMemo(() => kpoList(payables), [payables]);
  return (
    <>
    <ListView
      key={`${payables}:${year}`}
      definition={definition}
      tabs={(
        <ListTabs
          value={payables ? 'payables' : 'receivables'}
          onValueChange={(v) => onSearch({ tab: v === 'receivables' ? undefined : v, filter: undefined, sort: undefined, q: undefined })}
          tabs={[{ value: 'receivables', label: t('kpo.tab_receivables') }, { value: 'payables', label: t('kpo.tab_payables') }]}
        />
      )}
      summary={summary ? <Summary s={payables ? summary.payables : summary.receivables} /> : null}
      state={toListState(search)}
      onStateChange={(p) => onSearch(toSearchPatch(p))}
      fetchPage={(input) => listKpo(spId, inPeriod(input, year, undefined, 'date', [{ part: { eq: payables ? 'PAYABLE' : 'RECEIVABLE' } }]))}
      queryScope={['sp', spId, 'kpo', year, payables]}
      onOpenRow={() => undefined}
      actions={(
        <>
          <YearSelect year={year} onChange={(y) => onSearch({ year: y })} />
          <BookPdfButton spId={spId} book="KPO" year={year} />
          <Button variant="secondary" size="sm" onClick={() => onSearch({ opening: true })}><History />{t('kpo.opening')}</Button>
          {payables ? <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('pdv.supplier_new')}</Button> : null}
        </>
      )}
    />
    {/* Supplier invoices are recorded here for every bigger SP, in PDV or not (26.7 part 2). */}
    <SupplierInvoiceDialog spId={spId} invoice={undefined} open={payables && !!search.new} onClose={() => onSearch({ new: undefined })} />
    <KpoOpeningDialog spId={spId} open={!!search.opening} part={payables ? 'PAYABLE' : 'RECEIVABLE'} onClose={() => onSearch({ opening: undefined })} />
    </>
  );
}
