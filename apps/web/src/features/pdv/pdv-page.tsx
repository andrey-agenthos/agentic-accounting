import type { SupplierInvoiceRow, VatMonth } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Figure, ListTabs, ListView, Money, Select, Sheet, SheetContent, StatStrip, StatTile, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { deleteSupplierInvoice, fetchSupplierInvoice, fetchVatYear, listSupplierInvoices, listVatMonths } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailRow, DetailSection } from '../shared/detail';
import { AdjustmentDialog } from './adjustment-dialog';
import { supplierInvoicesList, vatMonthsList } from './definition';
import { SupplierInvoiceDialog } from './supplier-invoice-dialog';

export type PdvSearch = ListSearch & { year?: number | undefined };
const SUPPLIER_TAB = 'supplier-invoices';

/** PDV of an SP in the PDV system (business 26.5): the months of a year and the supplier invoices behind the input PDV. */
export function PdvPage({ spId, search, onSearch }: { spId: string; search: PdvSearch; onSearch: (patch: Partial<PdvSearch>) => void }) {
  const t = useT();
  const year = search.year ?? Number(todayIso().slice(0, 4));
  const supplier = search.tab === SUPPLIER_TAB;
  const { data: vat } = useQuery({ queryKey: ['sp', spId, 'pdv-year', year], queryFn: () => fetchVatYear(spId, year) });
  const months = useMemo(() => vatMonthsList(), []);
  const invoices = useMemo(() => supplierInvoicesList(), []);
  const years = Array.from({ length: 5 }, (_, k) => Number(todayIso().slice(0, 4)) - k).map((y) => ({ value: String(y), label: String(y) }));
  const tabs = (
    <ListTabs
      value={supplier ? SUPPLIER_TAB : 'months'}
      onValueChange={(v) => onSearch({ tab: v === 'months' ? undefined : v, item: undefined, filter: undefined, sort: undefined, q: undefined })}
      tabs={[{ value: 'months', label: t('pdv.tab_months') }, { value: SUPPLIER_TAB, label: t('pdv.tab_supplier') }]}
    />
  );
  const strip = vat ? <YearStrip months={vat.months} /> : null;
  const yearSelect = <Select size="sm" className="w-24" value={String(year)} onValueChange={(v) => onSearch({ year: Number(v), item: undefined })} options={years} />;
  return (
    <>
      {supplier ? (
        <ListView
          key="supplier"
          definition={invoices}
          tabs={tabs}
          state={toListState(search)}
          onStateChange={(p) => onSearch(toSearchPatch(p))}
          fetchPage={(input) => listSupplierInvoices(spId, input)}
          queryScope={['sp', spId, 'supplier-invoices']}
          onOpenRow={(r) => onSearch({ item: r.id })}
          actions={<Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('pdv.supplier_new')}</Button>}
        />
      ) : (
        <ListView
          key={`months:${year}`}
          definition={months}
          tabs={tabs}
          summary={strip}
          state={toListState(search)}
          onStateChange={(p) => onSearch(toSearchPatch(p))}
          fetchPage={(input) => listVatMonths(spId, year, input)}
          queryScope={['sp', spId, 'pdv-year', year, 'list']}
          onOpenRow={(r) => onSearch({ item: r.id })}
          actions={yearSelect}
        />
      )}
      {supplier ? (
        <SupplierSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
      ) : (
        <MonthSheet month={vat?.months.find((m) => m.period === search.item)} onClose={() => onSearch({ item: undefined })} onAdjust={(p) => onSearch({ edit: p })} />
      )}
      {supplier ? (
        <SupplierEdit spId={spId} open={!!search.new || !!search.edit} id={search.edit} onClose={() => onSearch({ new: undefined, edit: undefined })} />
      ) : (
        <AdjustmentDialog spId={spId} month={vat?.months.find((m) => m.period === search.edit)} onClose={() => onSearch({ edit: undefined })} />
      )}
    </>
  );
}

function YearStrip({ months }: { months: readonly VatMonth[] }) {
  const t = useT();
  const sum = (k: 'output' | 'input' | 'due') => months.reduce((a, m) => a + Number(m[k]), 0).toFixed(2);
  const last = [...months].reverse().find((m) => m.in_pdv);
  return (
    <StatStrip>
      <StatTile tone="neutral" label={t('pdv.year_output')} value={<Money amount={sum('output')} />} />
      <StatTile tone="neutral" label={t('pdv.year_input')} value={<Money amount={sum('input')} />} />
      <StatTile tone={Number(sum('due')) > 0 ? 'danger' : 'neutral'} label={t('pdv.year_due')} value={<Money amount={sum('due')} {...(Number(sum('due')) > 0 ? { tone: 'out' as const } : {})} />} />
      {last && Number(last.credit_out) > 0 ? <StatTile tone="success" label={t('pdv.credit_now')} value={<Money amount={last.credit_out} tone="in" />} /> : null}
    </StatStrip>
  );
}

function MonthSheet({ month, onClose, onAdjust }: { month: VatMonth | undefined; onClose: () => void; onAdjust: (period: string) => void }) {
  const t = useT();
  return (
    <Sheet open={!!month} onOpenChange={(o) => !o && onClose()}>
      {month ? (
        <SheetContent
          title={<Figure>{t('pdv.month_title', { period: month.period })}</Figure>}
          description={month.in_pdv ? undefined : t('pdv.not_in_pdv_month')}
          actions={month.in_pdv ? <Button variant="ghost" size="icon-sm" aria-label={t('pdv.adjust')} onClick={() => onAdjust(month.period)}><Pencil /></Button> : undefined}
        >
          <DetailSection>
            <div className="flex items-end justify-between gap-3">
              <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={month.due} /></div>
              <StatusBadge tone={Number(month.due) > 0 ? 'danger' : 'success'}>{t(Number(month.due) > 0 ? 'pdv.owed' : 'pdv.nothing_owed')}</StatusBadge>
            </div>
          </DetailSection>
          <DetailSection>
            <dl>
              <DetailRow label={t('pdv.col.output')}><Money amount={month.output} /></DetailRow>
              <DetailRow label={t('pdv.col.input')}><Money amount={month.input} /></DetailRow>
              <DetailRow label={t('pdv.col.adjustment')}><Money amount={month.adjustment} /></DetailRow>
              {month.adjustment_reason ? <DetailRow label={t('pdv.adjustment_reason')}>{month.adjustment_reason}</DetailRow> : null}
              <DetailRow label={t('pdv.col.credit_in')}><Money amount={month.credit_in} /></DetailRow>
              <DetailRow label={t('pdv.col.due')}><Money amount={month.due} /></DetailRow>
              <DetailRow label={t('pdv.col.credit_out')}><Money amount={month.credit_out} /></DetailRow>
              <DetailRow label={t('pdv.col.invoices')}>{month.invoices}</DetailRow>
              <DetailRow label={t('pdv.col.supplier_invoices')}>{month.supplier_invoices}</DetailRow>
            </dl>
          </DetailSection>
        </SheetContent>
      ) : null}
    </Sheet>
  );
}

function useSupplierRow(spId: string, id: string | undefined): SupplierInvoiceRow | undefined {
  const { data } = useQuery({ queryKey: ['sp', spId, 'supplier-invoice', id], queryFn: () => fetchSupplierInvoice(spId, id!), enabled: !!id });
  return data;
}

function SupplierSheet({ spId, id, onClose, onEdit }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const row = useSupplierRow(spId, id);
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteSupplierInvoice(spId, id!),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setConfirm(false); onClose(); toast(t('pdv.supplier_deleted')); },
    onError: (e) => { setConfirm(false); toast.error(errorText(t, e)); },
  });
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {row ? (
          <SheetContent
            title={row.supplier_name}
            description={<Figure>{row.number}</Figure>}
            actions={<Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(row.id)}><Pencil /></Button>}
            footer={<Button variant="secondary" className="flex-1 text-danger" onClick={() => setConfirm(true)}><Trash2 />{t('common.delete')}</Button>}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={row.vat_amount} /></div>
                <StatusBadge tone={row.vat_deductible ? 'success' : 'muted'}>{t(row.vat_deductible ? 'pdv.deductible' : 'pdv.not_deductible')}</StatusBadge>
              </div>
            </DetailSection>
            <DetailSection>
              <dl>
                {row.supplier_tax_id ? <DetailRow label={t('pdv.supplier_tax_id')}><Figure>{row.supplier_tax_id}</Figure></DetailRow> : null}
                <DetailRow label={t('pdv.col.invoice_date')}><DateText value={row.invoice_date} /></DetailRow>
                <DetailRow label={t('pdv.col.received_date')}><DateText value={row.received_date} /></DetailRow>
                {row.due_date ? <DetailRow label={t('pdv.due_date')}><DateText value={row.due_date} /></DetailRow> : null}
                <DetailRow label={t('pdv.col.net')}><Money amount={row.net_amount} /></DetailRow>
                <DetailRow label={t('pdv.col.vat')}><Money amount={row.vat_amount} /></DetailRow>
                <DetailRow label={t('pdv.col.total')}><Money amount={row.total} /></DetailRow>
                {row.note ? <DetailRow label={t('pdv.note')}>{row.note}</DetailRow> : null}
              </dl>
            </DetailSection>
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('pdv.supplier_delete_title')}
        description={t('pdv.supplier_delete_body')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function SupplierEdit({ spId, open, id, onClose }: { spId: string; open: boolean; id: string | undefined; onClose: () => void }) {
  const row = useSupplierRow(spId, id);
  if (id && !row) return null;
  return <SupplierInvoiceDialog spId={spId} invoice={row} open={open} onClose={onClose} />;
}
