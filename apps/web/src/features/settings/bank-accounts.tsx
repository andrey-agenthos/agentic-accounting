import { zodResolver } from '@hookform/resolvers/zod';
import { FirmBankAccountInputSchema, SpBankAccountInputSchema, type FirmBankAccount, type SpBankAccount } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Checkbox, ConfirmDialog, Dialog, DialogContent, Field, Figure, Input, Select, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import {
  createFirmBankAccount, createSpBankAccount, deleteFirmBankAccount, fetchFirmBankAccounts, fetchSpBankAccounts, updateFirmBankAccount, updateSpBankAccount,
} from '@/api';
import { Card, fieldError, useErrorToast } from './common';

type Row = FirmBankAccount | SpBankAccount;
type FirmForm = z.input<typeof FirmBankAccountInputSchema>;
type SpForm = z.input<typeof SpBankAccountInputSchema>;
const CURRENCIES = ['BAM', 'EUR', 'USD'] as const;

/** Bank accounts of the firm (receiving fees) or of an SP. `readOnly` shows the restricted-row note and hides the actions. */
export function BankAccounts({ scope, readOnly }: { scope: { kind: 'firm' } | { kind: 'sp'; spId: string }; readOnly: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const key = scope.kind === 'firm' ? ['firm', 'bank-accounts'] : ['sp', scope.spId, 'bank-accounts'];
  const { data } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Row[]> => (scope.kind === 'firm' ? (await fetchFirmBankAccounts()).rows : (await fetchSpBankAccounts(scope.spId)).rows),
  });
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => deleteFirmBankAccount(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: key }); toast.success(t('settings.bank_deleted')); setRemoving(null); },
    onError,
  });
  const rows = data ?? [];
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
              <div className="flex items-center gap-2 text-[13.5px] font-medium">
                <Figure>{r.account_number}</Figure>
                {'currency' in r ? <span className="text-fg-faint">{r.currency}</span> : null}
                {r.is_default ? <StatusBadge tone="info">{t('settings.bank_default')}</StatusBadge> : null}
                {!r.is_active ? <StatusBadge tone="muted">{t('settings.bank_inactive')}</StatusBadge> : null}
              </div>
              <div className="truncate text-[12.5px] text-fg-muted">{[r.bank_name, r.iban].filter(Boolean).join(' · ')}</div>
            </div>
            {readOnly ? null : (
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>{t('common.edit')}</Button>
                {scope.kind === 'firm' ? <Button variant="ghost" size="sm" onClick={() => setRemoving(r)}>{t('common.delete')}</Button> : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing ? <BankDialog scope={scope} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} queryKey={key} /> : null}
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} destructive pending={remove.isPending}
        title={t('settings.bank_delete_title')} description={t('settings.bank_delete_body')} confirmLabel={t('common.delete')} cancelLabel={t('common.cancel')}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </Card>
  );
}

function BankDialog({ scope, row, onClose, queryKey }: { scope: { kind: 'firm' } | { kind: 'sp'; spId: string }; row: Row | null; onClose: () => void; queryKey: string[] }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const sp = scope.kind === 'sp';
  const { control, register, handleSubmit, formState: { errors } } = useForm<SpForm>({
    resolver: zodResolver(sp ? SpBankAccountInputSchema : (FirmBankAccountInputSchema as unknown as typeof SpBankAccountInputSchema)),
    defaultValues: {
      bank_name: row?.bank_name ?? '', account_number: row?.account_number ?? '', iban: row?.iban ?? '',
      currency: row && 'currency' in row ? row.currency : 'BAM', is_default: row?.is_default ?? false, is_active: row?.is_active ?? true,
    },
  });
  const save = useMutation({
    mutationFn: (f: SpForm) => {
      if (scope.kind === 'firm') {
        const { currency: _c, ...body } = f as SpForm & FirmForm;
        void _c;
        return row ? updateFirmBankAccount(row.id, row.version, body) : createFirmBankAccount(body);
      }
      return row ? updateSpBankAccount(scope.spId, row.id, row.version, f) : createSpBankAccount(scope.spId, f);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey }); toast.success(t('common.saved')); onClose(); },
    onError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t(row ? 'settings.bank_edit' : 'settings.bank_new')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" form="bank-form" variant="primary" disabled={save.isPending}>{t('common.save')}</Button></>}
      >
        <form noValidate id="bank-form" className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit((f) => save.mutate(f))(e)}>
          <Field label={t('settings.bank_name')}><Input {...register('bank_name')} /></Field>
          <Field label={t('settings.bank_account_number')} error={fieldError(t, errors.account_number?.message)}><Input autoFocus {...register('account_number')} /></Field>
          <Field label={t('settings.bank_iban')} error={fieldError(t, errors.iban?.message)}><Input {...register('iban')} /></Field>
          {sp ? (
            <Field label={t('settings.bank_currency')}>
              <Controller control={control} name="currency" render={({ field }) => <Select value={field.value} onValueChange={field.onChange} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />} />
            </Field>
          ) : null}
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
