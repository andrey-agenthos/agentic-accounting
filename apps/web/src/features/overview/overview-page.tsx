import type { FilingKind, OverviewRow } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, ListView } from '@sp/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Banknote, FileArchive, FileCode, Mail, Percent, PiggyBank, ReceiptText, RefreshCw, Wallet } from 'lucide-react';
import { downloadMonthZip, fetchOverviewRow, listOverview, saveFormFile, setFiling } from '@/api';
import { UNDO_TOAST_MS } from '@/shared/config';
import { previousMonth } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import type { FirmSearch } from '@/shared/firm-search';
import { MonthSelect } from '@/shared/month-select';
import { overviewList } from './definition';
import { OverviewMonth } from './issues';
import { useRecalculateMonth } from './recalculate';
import { payMonthObligation, undoPayments, type Payment } from './payment';
import { useCan } from '../statements/use-role';

const filedOf = (r: OverviewRow, kind: FilingKind) => (kind === 'INCOME_TAX' ? r.tax_filed : kind === 'VAT' ? r.vat_filed : r.contributions_filed);

export type OverviewSearch = ListSearch & FirmSearch & { month?: string | undefined };

export function OverviewPage({ search, onSearch }: { search: OverviewSearch; onSearch: (patch: Partial<OverviewSearch>) => void }) {
  const t = useT();
  const month = search.month ?? previousMonth();
  const qc = useQueryClient();
  const can = useCan();
  /** Saves filing marks without a toast of its own: the bulk run says how each action ended. */
  const saveFiling = async (kind: FilingKind, spIds: readonly string[], filed: boolean) => {
    if (!spIds.length) return;
    await setFiling(month, [...spIds], kind, filed);
    await qc.invalidateQueries({ queryKey: ['firm'] });
  };
  const recalculate = useRecalculateMonth(month);
  /**
   * Bulk "filed" for the selected entrepreneurs' month (business 6.2.1). Already filed ones are left as they are, and
   * undo clears the mark only on those this action changed.
   */
  const markFiled = (kind: FilingKind) => async (ids: readonly string[]) => {
    const rows = await Promise.all(ids.map((id) => fetchOverviewRow(id, month)));
    const changed = rows.filter((r) => !filedOf(r, kind) && (kind !== 'VAT' || r.pdv_status === 'IN_PDV')).map((r) => r.id);
    await saveFiling(kind, changed, true);
    return changed.length ? () => saveFiling(kind, changed, false) : undefined;
  };
  /**
   * Bulk "paid" for one kind: pays the month's open obligation in full today and marks the return filed (paid implies filed).
   * Undo reverses exactly what this action changed.
   */
  const markPaid = (kind: FilingKind | 'SERVICE_FEE') => async (ids: readonly string[]) => {
    const rows = await Promise.all(ids.map((id) => fetchOverviewRow(id, month)));
    // The service fee has no return to file.
    const unfiled = kind === 'SERVICE_FEE' ? [] : rows.filter((r) => !filedOf(r, kind)).map((r) => r.id);
    const paid: Payment[] = [];
    try {
      for (const r of rows) paid.push(...await payMonthObligation(r.id, month, kind));
      const filedNow = unfiled.filter((id) => paid.some((p) => p.spId === id));
      if (kind !== 'SERVICE_FEE') await saveFiling(kind, filedNow, true);
      if (!paid.length) return undefined;
      return async () => {
        await undoPayments(paid);
        if (kind !== 'SERVICE_FEE') await saveFiling(kind, filedNow, false);
        await qc.invalidateQueries({ queryKey: ['firm'] });
      };
    } catch (e) {
      await undoPayments(paid);
      throw e;
    } finally {
      await qc.invalidateQueries({ queryKey: ['firm'] });
    }
  };
  /** The month's slips and forms of the selected entrepreneurs as one ZIP (business 6.2 bulk). Those without files are left out and counted. */
  const downloadZip = (xml: boolean) => async (ids: readonly string[]) => {
    const file = await downloadMonthZip(month, ids, xml);
    saveFormFile(file);
    return { note: t('overview.zip_done', { included: file.included, skipped: file.skipped }) };
  };
  const definition = {
    ...overviewList,
    bulkDisplay: 'menu' as const,
    // The order is the order they run in: right figures first, then the files (the archive holds only what is still open, so
    // before paying), then filed, then paid.
    bulkActions: [
      // Business 8.6: no confirmation, it changes no paid or waived row and can be run again.
      ...(can('obligations:write') ? [{
        key: 'recalculate', label: 'obligation.recalculate' as const, section: 'overview.bulk_section_prepare' as const, icon: RefreshCw, requiredForNext: true,
        run: async (ids: readonly string[]) => ({ note: await recalculate(ids) }),
      }] : []),
      ...(can('forms:download') ? [
        { key: 'zip', label: 'overview.bulk_zip' as const, section: 'overview.bulk_section_prepare' as const, icon: FileArchive, exclusive: 'zip', run: downloadZip(false) },
        { key: 'zip_xml', label: 'overview.bulk_zip_xml' as const, section: 'overview.bulk_section_prepare' as const, icon: FileCode, exclusive: 'zip', run: downloadZip(true) },
      ] : []),
      ...(can('obligations:write') ? [
        {
          key: 'tax_filed', label: 'overview.bulk_tax_filed' as const, section: 'overview.bulk_section_filed' as const, icon: ReceiptText, run: markFiled('INCOME_TAX'),
          confirm: { title: 'attention.bulk.tax_filed_title' as const, body: 'attention.bulk.tax_filed_body' as const },
        },
        {
          key: 'contributions_filed', label: 'overview.bulk_contributions_filed' as const, section: 'overview.bulk_section_filed' as const, icon: PiggyBank, run: markFiled('CONTRIBUTIONS'),
          confirm: { title: 'attention.bulk.contributions_filed_title' as const, body: 'attention.bulk.contributions_filed_body' as const },
        },
        {
          key: 'vat_filed', label: 'overview.bulk_vat_filed' as const, section: 'overview.bulk_section_filed' as const, icon: Percent, run: markFiled('VAT'),
          confirm: { title: 'overview.bulk_vat_filed_title' as const, body: 'overview.bulk_vat_filed_body' as const },
        },
        {
          key: 'tax_paid', label: 'overview.bulk_tax_paid' as const, section: 'overview.bulk_section_paid' as const, icon: Banknote, run: markPaid('INCOME_TAX'),
          confirm: { title: 'overview.bulk_tax_paid_title' as const, body: 'overview.bulk_tax_paid_body' as const },
        },
        {
          key: 'contributions_paid', label: 'overview.bulk_contributions_paid' as const, section: 'overview.bulk_section_paid' as const, icon: Wallet, run: markPaid('CONTRIBUTIONS'),
          confirm: { title: 'overview.bulk_contributions_paid_title' as const, body: 'overview.bulk_contributions_paid_body' as const },
        },
        {
          key: 'vat_paid', label: 'overview.bulk_vat_paid' as const, section: 'overview.bulk_section_paid' as const, icon: Percent, run: markPaid('VAT'),
          confirm: { title: 'overview.bulk_vat_paid_title' as const, body: 'overview.bulk_vat_paid_body' as const },
        },
        {
          key: 'fee_paid', label: 'overview.bulk_fee_paid' as const, section: 'overview.bulk_section_paid' as const, icon: Banknote, run: markPaid('SERVICE_FEE'),
          confirm: { title: 'overview.bulk_fee_paid_title' as const, body: 'overview.bulk_fee_paid_body' as const },
        },
      ] : []),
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
        undoToastMs={UNDO_TOAST_MS}
        describeError={(e) => errorText(t, e)}
        queryScope={['firm', 'overview', month]}
        onOpenRow={(r) => onSearch({ sp: r.id, task: undefined })}
        actions={
          <>
            <MonthSelect tone="highlight" value={month} onChange={(m) => onSearch({ month: m })} />
            <Button variant="primary" asChild>
              <Link to="/monthly-obligations" search={{ month }}><Mail />{t('overview.send_all')}</Link>
            </Button>
          </>
        }
      />
    </OverviewMonth.Provider>
  );
}
