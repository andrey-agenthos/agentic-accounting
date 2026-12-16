import { ApiError } from '@sp/api-client';
import { FixedAssetInputSchema, type ExpenseDetail, type FixedAssetInput, type FixedAssetRow, type KssEntryRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import {
  Button, ConfirmDialog, DatePicker, DateText, Dialog, DialogContent, Field, Figure, Input, ListTabs, ListView, Money, Sheet, SheetContent, StatusBadge, Textarea, toast,
  type ListDefinition,
} from '@sp/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Landmark, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { createAsset, deleteAsset, disposeAsset, fetchAsset, fetchExpense, listAssets, listKssEntries, runDepreciation, undisposeAsset, updateAsset } from '@/api';
import { todayIso } from '@/shared/dates';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailRow, DetailSection } from '../shared/detail';
import { BookPdfButton, YearSelect, inPeriod, thisYear, type BookSearch } from './shared';

const ENTRY_KINDS = {
  OPENING: { label: 'kss.kind.opening', tone: 'neutral' }, ACQUISITION: { label: 'kss.kind.acquisition', tone: 'info' },
  DEPRECIATION: { label: 'kss.kind.depreciation', tone: 'progress' }, DISPOSAL: { label: 'kss.kind.disposal', tone: 'warning' },
} as const;
const ASSET_STATUSES = { ACTIVE: { label: 'kss.status.active', tone: 'success' }, DISPOSED: { label: 'kss.status.disposed', tone: 'muted' } } as const;
const money = (key: string, header: MessageKey, aggregate = false) =>
  ({ key, header, type: 'money' as const, width: { default: 130, min: 100 }, sortable: true, align: 'end' as const, ...(aggregate ? { aggregate: 'sum' as const } : {}) });

export const kssEntriesList = (): ListDefinition<KssEntryRow> => ({
  tableKey: 'kss-entries',
  title: 'kss.title',
  icon: Landmark,
  countLabel: 'kss.entries_count',
  searchPlaceholder: 'kss.search',
  emptyTitle: 'kss.empty_title',
  emptyBody: 'kss.empty_body',
  defaultSort: [{ field: 'book_number', direction: 'asc' }],
  columns: [
    { key: 'book_number', header: 'kss.col.number', type: 'code', width: { default: 80, min: 64 }, sortable: true, pinned: 'left' },
    { key: 'entry_date', header: 'kss.col.date', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    { key: 'name', header: 'kss.col.name', type: 'text', width: { default: 220, min: 140 }, sortable: true },
    { key: 'document', header: 'kss.col.document', type: 'text', width: { default: 160, min: 100 } },
    { key: 'kind', header: 'kss.col.kind', type: 'status', width: { default: 130, min: 100 }, statuses: ENTRY_KINDS },
    money('acquisition_value', 'kss.col.acquisition_value', true),
    { key: 'rate', header: 'kss.col.rate', type: 'number', width: { default: 80, min: 64 }, align: 'end' },
    money('depreciation', 'kss.col.depreciation', true),
    money('accumulated', 'kss.col.accumulated'),
    money('written_down', 'kss.col.written_down'),
    money('sale_value', 'kss.col.sale_value', true),
    money('gain', 'kss.col.gain', true),
    { key: 'kr_number', header: 'kss.col.kr_number', type: 'number', width: { default: 90, min: 70 }, align: 'end' },
  ],
  filterFields: [
    { key: 'entry_date', label: 'kss.col.date', editor: 'date_range' },
    { key: 'name', label: 'kss.col.name', editor: 'text' },
    { key: 'kind', label: 'kss.col.kind', editor: 'multi_select', options: Object.entries(ENTRY_KINDS).map(([value, s]) => ({ value, label: s.label })) },
  ],
  card: { title: 'name', subtitle: 'entry_date', amount: 'written_down', badge: 'kind', meta: ['book_number', 'depreciation'] },
});

export const assetsList = (): ListDefinition<FixedAssetRow> => ({
  tableKey: 'kss-assets',
  title: 'kss.title',
  icon: Landmark,
  countLabel: 'kss.assets_count',
  searchPlaceholder: 'kss.search',
  emptyTitle: 'kss.assets_empty_title',
  emptyBody: 'kss.assets_empty_body',
  defaultSort: [{ field: 'acquired_on', direction: 'desc' }],
  columns: [
    { key: 'name', header: 'kss.col.name', type: 'text', width: { default: 240, min: 140 }, sortable: true, pinned: 'left' },
    { key: 'inventory_number', header: 'kss.col.inventory_number', type: 'code', width: { default: 120, min: 90 }, sortable: true },
    { key: 'acquired_on', header: 'kss.col.acquired_on', type: 'date', width: { default: 120, min: 100 }, sortable: true },
    money('value', 'kss.col.acquisition_value', true),
    money('accumulated', 'kss.col.accumulated', true),
    money('written_down', 'kss.col.written_down', true),
    { key: 'status', header: 'kss.col.status', type: 'status', width: { default: 120, min: 100 }, statuses: ASSET_STATUSES },
  ],
  filterFields: [
    { key: 'acquired_on', label: 'kss.col.acquired_on', editor: 'date_range' },
    { key: 'status', label: 'kss.col.status', editor: 'multi_select', options: Object.entries(ASSET_STATUSES).map(([value, s]) => ({ value, label: s.label })) },
  ],
  card: { title: 'name', subtitle: 'acquired_on', amount: 'written_down', badge: 'status', meta: ['inventory_number', 'value'] },
});

/** Knjiga stalnih sredstava (business 26.8): the book rows of a year, and the assets. */
export type KssSearch = ListSearch & BookSearch & { from_expense?: string | undefined };

export function KssPage({ spId, search, onSearch }: { spId: string; search: KssSearch; onSearch: (p: Partial<KssSearch>) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const year = search.year ?? thisYear();
  const assets = search.tab === 'assets';
  const entriesDef = useMemo(() => kssEntriesList(), []);
  const assetsDef = useMemo(() => assetsList(), []);
  const [confirmRun, setConfirmRun] = useState(false);
  const run = useMutation({
    mutationFn: () => runDepreciation(spId, year),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setConfirmRun(false); toast.success(t('kss.depreciation_done', { rows: r.rows, year: r.year })); },
    onError: (e) => { setConfirmRun(false); toast.error(errorText(t, e)); },
  });
  const tabs = (
    <ListTabs
      value={assets ? 'assets' : 'entries'}
      onValueChange={(v) => onSearch({ tab: v === 'entries' ? undefined : v, item: undefined, filter: undefined, sort: undefined, q: undefined })}
      tabs={[{ value: 'entries', label: t('kss.tab_entries') }, { value: 'assets', label: t('kss.tab_assets') }]}
    />
  );
  const actions = (
    <>
      {assets ? null : <YearSelect year={year} onChange={(y) => onSearch({ year: y })} />}
      {assets ? null : <BookPdfButton spId={spId} book="KSS" year={year} />}
      {assets ? null : <Button variant="secondary" onClick={() => setConfirmRun(true)}><Calculator />{t('kss.run_depreciation', { year })}</Button>}
      <Button variant="primary" onClick={() => onSearch({ new: true })}><Plus />{t('kss.new_asset')}</Button>
    </>
  );
  return (
    <>
      {assets ? (
        <ListView
          key="assets"
          definition={assetsDef}
          tabs={tabs}
          state={toListState(search)}
          onStateChange={(p) => onSearch(toSearchPatch(p))}
          fetchPage={(input) => listAssets(spId, input)}
          queryScope={['sp', spId, 'kss-assets']}
          onOpenRow={(r) => onSearch({ item: r.id })}
          actions={actions}
        />
      ) : (
        <ListView
          key={`entries:${year}`}
          definition={entriesDef}
          tabs={tabs}
          state={toListState(search)}
          onStateChange={(p) => onSearch(toSearchPatch(p))}
          fetchPage={(input) => listKssEntries(spId, inPeriod(input, year, undefined, 'entry_date'))}
          queryScope={['sp', spId, 'kss-entries', year]}
          onOpenRow={(r) => onSearch({ item: r.asset_id })}
          actions={actions}
        />
      )}
      <AssetSheet spId={spId} id={search.item} onClose={() => onSearch({ item: undefined })} onEdit={(id) => onSearch({ edit: id })} />
      <AssetDialog spId={spId} open={!!search.new} fromExpense={search.from_expense} onClose={() => onSearch({ new: undefined, from_expense: undefined })} />
      <AssetEditDialog spId={spId} id={search.edit} onClose={() => onSearch({ edit: undefined })} />
      <ConfirmDialog
        open={confirmRun}
        onOpenChange={setConfirmRun}
        title={t('kss.run_depreciation', { year })}
        description={t('kss.run_depreciation_body', { year })}
        confirmLabel={t('kss.run')}
        cancelLabel={t('common.cancel')}
        pending={run.isPending}
        onConfirm={() => run.mutate()}
      />
    </>
  );
}

function AssetDialog({ spId, open, fromExpense, onClose }: { spId: string; open: boolean; fromExpense: string | undefined; onClose: () => void }) {
  const { data: expense, isLoading } = useQuery({ queryKey: ['sp', spId, 'expense', fromExpense], queryFn: () => fetchExpense(spId, fromExpense!), enabled: open && !!fromExpense });
  if (!open || (fromExpense && isLoading)) return null;
  return <AssetForm key={expense?.id ?? 'new'} spId={spId} expense={expense} onClose={onClose} />;
}

function AssetEditDialog({ spId, id, onClose }: { spId: string; id: string | undefined; onClose: () => void }) {
  const { data: asset } = useQuery({ queryKey: ['sp', spId, 'asset', id], queryFn: () => fetchAsset(spId, id!), enabled: !!id });
  if (!id || !asset) return null;
  return <AssetForm key={`${asset.id}:${asset.version}`} spId={spId} expense={undefined} asset={asset} onClose={onClose} />;
}

/** Money of the API (`1234.50`) as typed in the dialog (`1234,50`). */
const typed = (v: string): string => v.replace('.', ',');

/** Net BAM value of a purchase: the amount without its deductible input PDV. */
const netOf = (e: ExpenseDetail): string => (Number(e.amount_bam ?? e.amount) - Number(e.vat_amount)).toFixed(2).replace('.', ',');

/** "Novo stalno sredstvo", or editing `asset`: a disposed asset keeps its amounts and dates (business 26.8). */
function AssetForm({ spId, expense, asset, onClose }: { spId: string; expense: ExpenseDetail | undefined; asset?: FixedAssetRow; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const locked = asset?.status === 'DISPOSED';
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<FixedAssetInput>({
    resolver: zodResolver(FixedAssetInputSchema),
    defaultValues: asset ? {
      name: asset.name, inventory_number: asset.inventory_number ?? '', acquired_on: asset.acquired_on, document_number: asset.document_number ?? '',
      document_date: asset.document_date ?? '', value: typed(asset.value), opening_depreciation: Number(asset.opening_depreciation) > 0 ? typed(asset.opening_depreciation) : '',
      useful_life_years: asset.useful_life_years, rate: typed(asset.rate), note: asset.note ?? '',
    } : {
      name: expense?.title ?? '', inventory_number: '', acquired_on: expense?.date ?? todayIso(), document_number: '', document_date: '',
      value: expense ? netOf(expense) : '', opening_depreciation: '', useful_life_years: 5, rate: '', note: '',
      ...(expense ? { expense_id: expense.id, ...(expense.supplier_invoice_id ? { supplier_invoice_id: expense.supplier_invoice_id } : {}) } : {}),
    },
  });
  const save = useMutation({
    mutationFn: (v: FixedAssetInput) => {
      if (!asset) return createAsset(spId, v);
      const { expense_id: _e, supplier_invoice_id: _s, ...fields } = v;
      return updateAsset(spId, asset.id, { ...fields, expected_version: asset.version });
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t(asset ? 'kss.updated' : 'kss.saved')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof FixedAssetInput, { message: key });
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(asset ? 'kss.edit_asset' : 'kss.new_asset')}
        description={asset ? t(locked ? 'kss.edit_locked_hint' : 'kss.edit_hint') : expense ? t('kss.from_expense_hint', { title: expense.title }) : t('kss.new_asset_hint')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="asset-form" disabled={save.isPending}>{t('common.save')}</Button></>}
      >
        <form noValidate id="asset-form" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
            <Field label={t('kss.col.name')} error={err(errors.name?.message)}><Input autoFocus {...register('name')} /></Field>
            <Field label={t('kss.col.inventory_number')}><Input className="font-figures" {...register('inventory_number')} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('kss.col.acquired_on')} error={err(errors.acquired_on?.message)}>
              <Controller control={control} name="acquired_on" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('kss.col.acquired_on')} disabled={locked} />} />
            </Field>
            <Field label={t('kss.col.acquisition_value')} error={err(errors.value?.message)}><Input inputMode="decimal" className="text-right font-figures" disabled={locked} {...register('value')} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('kss.document_number')}><Input {...register('document_number')} /></Field>
            <Field label={t('kss.document_date')}>
              <Controller control={control} name="document_date" render={({ field }) => <DatePicker value={field.value ?? ''} onChange={field.onChange} placeholder={t('kss.document_date')} />} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('kss.useful_life')} error={err(errors.useful_life_years?.message)}><Input inputMode="numeric" className="text-right font-figures" disabled={locked} {...register('useful_life_years', { valueAsNumber: true })} /></Field>
            <Field label={t('kss.col.rate')} hint={t('kss.rate_hint')} error={err(errors.rate?.message)}><Input inputMode="decimal" className="text-right font-figures" disabled={locked} {...register('rate')} /></Field>
          </div>
          <Field label={t('kss.opening_depreciation')} hint={t('kss.opening_hint')} error={err(errors.opening_depreciation?.message)}>
            <Input inputMode="decimal" className="text-right font-figures" disabled={locked} {...register('opening_depreciation')} />
          </Field>
          <Field label={t('pdv.note')}><Textarea rows={2} {...register('note')} /></Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssetSheet({ spId, id, onClose, onEdit }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { data: asset } = useQuery({ queryKey: ['sp', spId, 'asset', id], queryFn: () => fetchAsset(spId, id!), enabled: !!id });
  const [confirm, setConfirm] = useState(false);
  const [dispose, setDispose] = useState(false);
  const [undo, setUndo] = useState(false);
  const undispose = useMutation({
    mutationFn: () => undisposeAsset(spId, asset!.id, asset!.version),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setUndo(false); toast.success(t('kss.undisposed')); },
    onError: (e) => { setUndo(false); toast.error(errorText(t, e)); },
  });
  const remove = useMutation({
    mutationFn: () => deleteAsset(spId, id!),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setConfirm(false); onClose(); toast(t('kss.deleted')); },
    onError: (e) => { setConfirm(false); toast.error(errorText(t, e)); },
  });
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {asset ? (
          <SheetContent
            title={asset.name}
            description={asset.inventory_number ? <Figure>{asset.inventory_number}</Figure> : undefined}
            actions={<Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(asset.id)}><Pencil /></Button>}
            footer={asset.status === 'ACTIVE' ? (
              <>
                <Button variant="secondary" className="flex-1" onClick={() => setDispose(true)}>{t('kss.dispose')}</Button>
                <Button variant="secondary" className="text-danger" aria-label={t('common.delete')} onClick={() => setConfirm(true)}><Trash2 /></Button>
              </>
            ) : <Button variant="secondary" className="flex-1" onClick={() => setUndo(true)}>{t('kss.undispose')}</Button>}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={asset.written_down} /></div>
                <StatusBadge tone={ASSET_STATUSES[asset.status].tone}>{t(ASSET_STATUSES[asset.status].label)}</StatusBadge>
              </div>
            </DetailSection>
            <DetailSection>
              <dl>
                <DetailRow label={t('kss.col.acquired_on')}><DateText value={asset.acquired_on} /></DetailRow>
                <DetailRow label={t('kss.col.acquisition_value')}><Money amount={asset.value} /></DetailRow>
                <DetailRow label={t('kss.useful_life')}>{asset.useful_life_years}</DetailRow>
                <DetailRow label={t('kss.col.rate')}>{`${asset.rate} %`}</DetailRow>
                <DetailRow label={t('kss.col.accumulated')}><Money amount={asset.accumulated} /></DetailRow>
                <DetailRow label={t('kss.col.written_down')}><Money amount={asset.written_down} /></DetailRow>
                {asset.document_number ? <DetailRow label={t('kss.document_number')}>{asset.document_number}</DetailRow> : null}
                {asset.document_date ? <DetailRow label={t('kss.document_date')}><DateText value={asset.document_date} /></DetailRow> : null}
                {asset.disposed_on ? <DetailRow label={t('kss.disposed_on')}><DateText value={asset.disposed_on} /></DetailRow> : null}
                {asset.sale_value ? <DetailRow label={t('kss.col.sale_value')}><Money amount={asset.sale_value} /></DetailRow> : null}
                {asset.note ? <DetailRow label={t('pdv.note')}>{asset.note}</DetailRow> : null}
              </dl>
            </DetailSection>
          </SheetContent>
        ) : null}
      </Sheet>
      {asset && dispose ? <DisposeDialog spId={spId} asset={asset} onClose={() => setDispose(false)} /> : null}
      <ConfirmDialog
        open={undo}
        onOpenChange={setUndo}
        title={t('kss.undispose_title')}
        description={t('kss.undispose_body')}
        confirmLabel={t('kss.undispose')}
        cancelLabel={t('common.cancel')}
        pending={undispose.isPending}
        onConfirm={() => undispose.mutate()}
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('kss.delete_title')}
        description={t('kss.delete_body')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function DisposeDialog({ spId, asset, onClose }: { spId: string; asset: FixedAssetRow; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { control, register, handleSubmit, setError, formState: { errors } } = useForm<{ disposed_on: string; sale_value: string }>({ defaultValues: { disposed_on: todayIso(), sale_value: '0' } });
  const save = useMutation({
    mutationFn: (v: { disposed_on: string; sale_value: string }) => disposeAsset(spId, asset.id, asset.version, v),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t('kss.disposed')); onClose(); },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as 'disposed_on' | 'sale_value', { message: key });
        return;
      }
      toast.error(errorText(t, e));
    },
  });
  const err = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('kss.dispose_title', { name: asset.name })}
        description={t('kss.dispose_hint')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="dispose-form" disabled={save.isPending}>{t('kss.dispose')}</Button></>}
      >
        <form noValidate id="dispose-form" className="grid grid-cols-2 gap-3" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)}>
          <Field label={t('kss.disposed_on')} error={err(errors.disposed_on?.message)}>
            <Controller control={control} name="disposed_on" render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} placeholder={t('kss.disposed_on')} />} />
          </Field>
          <Field label={t('kss.col.sale_value')} error={err(errors.sale_value?.message)}><Input inputMode="decimal" className="text-right font-figures" {...register('sale_value')} /></Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
