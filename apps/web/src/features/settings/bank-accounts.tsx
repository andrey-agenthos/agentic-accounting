import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { BANK_ACCOUNT_KINDS, BANK_CURRENCIES, BankAccountUseSchema, SpBankAccountInputSchema, type BankAccountUse, type BankAccountKind, type FirmBankAccount, type SpBankAccount } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, ConfirmDialog, Dialog, DialogContent, Field, Figure, Input, RadioGroup, RadioItem, Select, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import {
  createFirmBankAccount, createSpBankAccount, deleteFirmBankAccount, deleteSpBankAccount, fetchFirmBankAccounts, fetchSpBankAccounts, updateFirmBankAccount, updateSpBankAccount,
} from '@/api';
import { accountNumberOf } from '@/shared/bank-account';
import { AccountInUseDialog } from './account-in-use-dialog';
import { Card, fieldError, useErrorToast } from './common';

type Row = FirmBankAccount | SpBankAccount;
/** The firm and the SP accounts share one input schema (business 11.7, 19.2). */
type AccountForm = z.input<typeof SpBankAccountInputSchema>;
const FOREIGN_CURRENCIES = BANK_CURRENCIES.filter((c) => c !== 'BAM');

/** Bank accounts of the firm (receiving fees) or of an SP. `readOnly` shows the restricted-row note and hides the actions. */
export function BankAccounts({ scope, readOnly }: { scope: { kind: 'firm' } | { kind: 'sp'; spId: string }; readOnly: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const key = scope.kind === 'firm' ? ['firm', 'bank-accounts'] : ['sp', scope.spId, 'bank-accounts'];
  const { data } = useQuery({
    queryKey: key,
    // The whole answer, not just its rows: the invoice screens read the SP's accounts from the same cache entry.
    queryFn: (): Promise<{ rows: Row[] }> => (scope.kind === 'firm' ? fetchFirmBankAccounts() : fetchSpBankAccounts(scope.spId)),
  });
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [inUse, setInUse] = useState<{ row: Row; use: BankAccountUse } | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => (scope.kind === 'firm' ? deleteFirmBankAccount(id) : deleteSpBankAccount(scope.spId, id)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); toast.success(t('settings.bank_deleted')); setRemoving(null); },
    onError: (e) => {
      const use = e instanceof ApiError && e.code === 'BANK_ACCOUNT_IN_USE' ? BankAccountUseSchema.safeParse(e.params) : null;
      if (!use?.success || !removing) return onError(e);
      setInUse({ row: removing, use: use.data });
      setRemoving(null);
    },
  });
  // The rest of the account stays as it is; it only stops being offered (and being the default).
  const deactivate = useMutation({
    mutationFn: async (row: Row) => { if (scope.kind === 'sp') await updateSpBankAccount(scope.spId, row.id, row.version, { ...toForm(row), is_default: false, is_active: false }); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); toast.success(t('settings.bank_deactivated')); setInUse(null); },
    onError,
  });
  const rows = data?.rows ?? [];
  return (
    <Card
      title={t('settings.bank_title')}
      hint={readOnly ? t('settings.restricted_hint') : t(scope.kind === 'firm' ? 'settings.bank_firm_hint' : 'settings.bank_sp_hint')}
      actions={readOnly ? undefined : <Button size="sm" onClick={() => setEditing('new')}><Plus />{t('common.add')}</Button>}
    >
      {rows.length === 0 ? <p className="text-[13px] text-fg-muted">{t('settings.bank_empty')}</p> : null}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                <Figure>{accountNumberOf(r)}</Figure>
                <span className="text-fg-faint">{r.currency}</span>
                <StatusBadge tone={r.kind === 'FOREIGN' ? 'sent' : 'neutral'}>{t(`settings.bank_chip_${r.kind}`)}</StatusBadge>
                {r.is_default ? <StatusBadge tone="info">{t('settings.bank_default')}</StatusBadge> : null}
                {!r.is_active ? <StatusBadge tone="muted">{t('settings.bank_inactive')}</StatusBadge> : null}
                {r.kind === 'FOREIGN' && !r.swift ? <StatusBadge tone="warning">{t('settings.bank_incomplete')}</StatusBadge> : null}
                {'origin' in r && r.origin === 'STATEMENT' ? <StatusBadge tone="muted">{t('settings.bank_from_statement')}</StatusBadge> : null}
              </div>
              <div className="truncate text-[12.5px] text-fg-muted">
                {[
                  r.bank_name,
                  r.kind === 'FOREIGN' && r.swift ? `SWIFT ${r.swift}` : null,
                  r.intermediary_bank_name ? t('settings.bank_intermediary_short', { name: r.intermediary_bank_name }) : null,
                ].filter(Boolean).join(' · ')}
              </div>
            </div>
            {readOnly ? null : (
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>{t('common.edit')}</Button>
                <Button variant="ghost" size="sm" onClick={() => setRemoving(r)}>{t('common.delete')}</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing ? <BankDialog scope={scope} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} queryKey={key} /> : null}
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} destructive pending={remove.isPending}
        title={t('settings.bank_delete_title')} description={t(scope.kind === 'firm' ? 'settings.bank_delete_body' : 'settings.bank_delete_body_sp')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
      {inUse && scope.kind === 'sp' ? (
        <AccountInUseDialog
          spId={scope.spId} account={inUse.row} use={inUse.use} pending={deactivate.isPending}
          onDeactivate={() => deactivate.mutate(inUse.row)} onClose={() => setInUse(null)}
        />
      ) : null}
    </Card>
  );
}

function toForm(row: Row | null): AccountForm {
  return {
    kind: row?.kind ?? 'DOMESTIC',
    bank_name: row?.bank_name ?? '', bank_address: row?.bank_address ?? '', account_number: row?.account_number ?? '',
    iban: row?.iban ?? '', swift: row?.swift ?? '', currency: row?.currency ?? 'BAM',
    has_intermediary: !!(row?.intermediary_bank_name || row?.intermediary_swift),
    intermediary_bank_name: row?.intermediary_bank_name ?? '', intermediary_bank_address: row?.intermediary_bank_address ?? '',
    intermediary_swift: row?.intermediary_swift ?? '',
    is_default: row?.is_default ?? false, is_active: row?.is_active ?? true,
  };
}

/** Kind first; the fields below switch with it (tech spec 11, business 11.7). */
function BankDialog({ scope, row, onClose, queryKey }: { scope: { kind: 'firm' } | { kind: 'sp'; spId: string }; row: Row | null; onClose: () => void; queryKey: string[] }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const { control, register, handleSubmit, setValue, getValues, formState: { errors } } = useForm<AccountForm>({
    resolver: zodResolver(SpBankAccountInputSchema),
    defaultValues: toForm(row),
  });
  const kind = useWatch({ control, name: 'kind' });
  const hasIntermediary = useWatch({ control, name: 'has_intermediary' });
  const foreign = kind === 'FOREIGN';
  const setKind = (k: BankAccountKind) => {
    setValue('kind', k);
    if (k === 'DOMESTIC') setValue('currency', 'BAM');
    else if (getValues('currency') === 'BAM') setValue('currency', 'EUR');
  };
  const save = useMutation({
    mutationFn: (f: AccountForm) => {
      if (scope.kind === 'firm') return row ? updateFirmBankAccount(row.id, row.version, f) : createFirmBankAccount(f);
      return row ? updateSpBankAccount(scope.spId, row.id, row.version, f) : createSpBankAccount(scope.spId, f);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey }); toast.success(t('common.saved')); onClose(); },
    onError,
  });
  const err = (m: string | undefined) => fieldError(t, m);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(row ? 'settings.bank_edit' : 'settings.bank_new')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="bank-form" variant="primary" disabled={save.isPending}>{t('common.save')}</Button></>}
      >
        <form noValidate id="bank-form" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
          <Field label={t('settings.bank_kind')}>
            <RadioGroup value={kind} onValueChange={(v) => setKind(v as BankAccountKind)} className="flex flex-wrap gap-x-5 gap-y-2">
              {BANK_ACCOUNT_KINDS.map((k) => (
                <label key={k} className="flex items-center gap-2 text-[14px]"><RadioItem value={k} />{t(`settings.bank_kind_${k}`)}</label>
              ))}
            </RadioGroup>
          </Field>
          <Field label={t('settings.bank_name')}><Input {...register('bank_name')} /></Field>
          {foreign ? (
            <>
              <Field label={t('settings.bank_address')}><Input {...register('bank_address')} /></Field>
              <Field label={t('settings.bank_currency')} error={err(errors.currency?.message)}>
                <Controller control={control} name="currency" render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} options={FOREIGN_CURRENCIES.map((c) => ({ value: c, label: c }))} />
                )} />
              </Field>
              <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
                <Field label={t('settings.bank_iban')} error={err(errors.iban?.message)}><Input autoFocus className="font-figures" {...register('iban')} /></Field>
                <Field label={t('settings.bank_swift')} error={err(errors.swift?.message)}><Input className="font-figures" {...register('swift')} /></Field>
              </div>
              <Field label={t('settings.bank_account_number_optional')} error={err(errors.account_number?.message)}>
                <Input inputMode="numeric" className="font-figures" {...register('account_number')} />
              </Field>
              <label className="flex items-center gap-2 text-[13.5px]">
                <Controller control={control} name="has_intermediary" render={({ field }) => <Checkbox checked={!!field.value} onCheckedChange={(v) => field.onChange(v === true)} />} />
                {t('settings.bank_has_intermediary')}
              </label>
              {hasIntermediary ? (
                <div className="flex flex-col gap-4 border-l-2 border-line pl-4">
                  <Field label={t('settings.bank_intermediary_name')} error={err(errors.intermediary_bank_name?.message)}><Input {...register('intermediary_bank_name')} /></Field>
                  <Field label={t('settings.bank_intermediary_address')}><Input {...register('intermediary_bank_address')} /></Field>
                  <Field label={t('settings.bank_intermediary_swift')} error={err(errors.intermediary_swift?.message)}><Input className="font-figures" {...register('intermediary_swift')} /></Field>
                </div>
              ) : null}
            </>
          ) : (
            <Field label={t('settings.bank_account_number')} error={err(errors.account_number?.message)}>
              <Input autoFocus inputMode="numeric" className="font-figures" {...register('account_number')} />
            </Field>
          )}
          <label className="flex items-center gap-2 text-[13.5px]">
            <Controller control={control} name="is_default" render={({ field }) => <Checkbox checked={!!field.value} onCheckedChange={(v) => field.onChange(v === true)} />} />
            {t('settings.bank_default')}
          </label>
          <label className="flex items-center gap-2 text-[13.5px]">
            <Controller control={control} name="is_active" render={({ field }) => <Checkbox checked={field.value !== false} onCheckedChange={(v) => field.onChange(v === true)} />} />
            {t('settings.bank_active')}
          </label>
        </form>
      </DialogContent>
    </Dialog>
  );
}
