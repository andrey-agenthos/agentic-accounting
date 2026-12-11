import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { ACTIVITY_TYPES, SpCreateSchema, type SpRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import {
  Button, Combobox, DatePicker, Dialog, DialogContent, Field, Input, Select, Skeleton, toast,
} from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { activateSp, createSp, fetchMunicipalities, fetchSp, inviteSpUser, updateSp } from '@/api';
import { SpFlags } from '@/shared/sp-flags';
import { CategoryFields } from './category-fields';
import { emptySpForm, rowToSpForm, STEP_FIELDS, toSpFields, type SpForm } from './form';
import { errorText } from '@/shared/error-text';

const FORM_ID = 'sp-wizard-form';
const STEP_LABELS = ['sp_wizard.step_basic', 'sp_wizard.step_owner', 'sp_wizard.step_service', 'sp_wizard.step_review'] as const satisfies readonly MessageKey[];

/** Empty strings are "not given"; the shared schema then judges only what the user typed. */
const resolver: Resolver<SpForm> = (values, context, options) =>
  zodResolver(SpCreateSchema as never)(toSpFields(values) as never, context, options as never) as never;

function Body({ row, step, onStep, onClose, onSaved }: { row: SpRow | undefined; step: number; onStep: (step: number, id?: string) => void; onClose: () => void; onSaved?: (() => void) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const municipalities = useQuery({ queryKey: ['reference', 'municipalities'], queryFn: fetchMunicipalities, staleTime: Infinity });
  const [duplicate, setDuplicate] = useState<{ id: string; name: string } | null>(null);
  const total = !row || row.status === 'DRAFT' ? 4 : 3;
  const { control, register, handleSubmit, trigger, getValues, setValue, setError, watch, formState: { errors } } = useForm<SpForm>({
    resolver,
    defaultValues: row ? rowToSpForm(row) : emptySpForm(),
  });
  // A message key, or (for a type error the schema has no key for) the generic "required" text; never raw schema text.
  const err = (m: string | undefined) => (m ? t(/\s/.test(m) ? 'common.required' : (m as MessageKey)) : undefined);

  const remember = (saved: SpRow) => { qc.setQueryData(['firm', 'sp', saved.id], saved); void qc.invalidateQueries({ queryKey: ['firm'], refetchType: 'inactive' }); void qc.invalidateQueries({ queryKey: ['firm', 'sps'] }); onSaved?.(); return saved; };
  const onFail = (e: unknown) => {
    if (!(e instanceof ApiError)) return void toast.error(t('errors.INTERNAL'));
    if (e.code === 'SP_JIB_DUPLICATE') {
      setError('jib', { message: e.messageKey });
      const p = e.params as { id?: string; name?: string } | undefined;
      return setDuplicate(p?.id ? { id: p.id, name: p.name ?? '' } : null);
    }
    if (e.fieldErrors) {
      for (const [path, key] of Object.entries(e.fieldErrors)) setError(path as keyof SpForm, { message: key });
      return;
    }
    toast.error(errorText(t, e));
  };
  const save = useMutation({
    mutationFn: (v: SpForm) => (row ? updateSp(row.id, row.version, toSpFields(v)) : createSp(toSpFields(v) as never)),
    onSuccess: remember,
    onError: onFail,
  });
  const activate = useMutation({
    mutationFn: (r: SpRow) => activateSp(r),
    onSuccess: (r) => { remember(r); toast.success(t('sps.activated')); onClose(); },
    onError: onFail,
  });
  const inviteUser = useMutation({
    mutationFn: (email: string) => inviteSpUser(row!.id, email),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm'] }); toast.success(t('sp_user.sent')); },
    onError: onFail,
  });
  const [inviteEmail, setInviteEmail] = useState(row?.contact_email ?? '');

  /** Autosave on every step change (business 5.3): validates the step, saves the whole draft, then moves. */
  const go = async (next: number) => {
    setDuplicate(null);
    if (next > step && !(await trigger([...STEP_FIELDS[step] ?? []]))) return;
    if (STEP_FIELDS[step]) {
      const saved = await save.mutateAsync(getValues()).catch(() => undefined);
      if (!saved) return;
      onStep(next, saved.id);
    } else onStep(next);
  };
  const finish = async () => {
    const saved = await save.mutateAsync(getValues()).catch(() => undefined);
    if (!saved) return;
    if (saved.status === 'DRAFT') activate.mutate(saved);
    else { toast.success(t('common.saved')); onClose(); }
  };

  const lastEditStep = total === 3 ? 3 : 4;
  const missing = (row?.missing ?? []).map((k) => t(`sp_form.${k}` as MessageKey));
  const draft = !row || row.status === 'DRAFT';
  const busy = save.isPending || activate.isPending;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="lg"
        title={t(row ? 'sp_wizard.title_edit' : 'sp_wizard.title_new')}
        description={`${t('sp_wizard.step_of', { n: step, total })} · ${t(STEP_LABELS[step - 1]!)}`}
        footer={
          <>
            {step > 1 ? <Button variant="secondary" disabled={busy} onClick={() => void go(step - 1)}>{t('sp_wizard.back')}</Button> : <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>}
            {step < lastEditStep ? (
              <Button variant="primary" disabled={busy} onClick={() => void go(step + 1)}>{t('sp_wizard.next')}</Button>
            ) : step === 4 ? (
              <Button variant="primary" disabled={busy || missing.length > 0} onClick={() => void finish()}>{t('sp_wizard.finish')}</Button>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void handleSubmit(() => finish())()}>{t('common.save')}</Button>
            )}
          </>
        }
      >
        <form noValidate id={FORM_ID} className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (step < lastEditStep) void go(step + 1); else if (step === 3) void finish(); }}>
          {step === 1 ? (
            <>
              <Field label={t('sp_form.name')} error={err(errors.name?.message)}><Input autoFocus {...register('name')} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('sp_form.jib')} error={err(errors.jib?.message)}><Input inputMode="numeric" className="font-figures" {...register('jib')} /></Field>
                <Field label={t('sp_form.registration_date')} error={err(errors.registration_date?.message)}>
                  <Controller control={control} name="registration_date" render={({ field }) => <DatePicker value={field.value || undefined} onChange={field.onChange} placeholder={t('sp_form.registration_date')} />} />
                </Field>
              </div>
              {duplicate ? (
                <p className="-mt-2 text-[12.5px]"><Link to="/entrepreneurs" search={{ item: duplicate.id }} className="text-accent underline">{duplicate.name}</Link></p>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('sp_form.activity_code')} error={err(errors.activity_code?.message)}><Input className="font-figures" {...register('activity_code')} /></Field>
                <Field label={t('sp_form.activity_type')} error={err(errors.activity_type?.message)}>
                  <Controller control={control} name="activity_type" render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} options={ACTIVITY_TYPES.map((a) => ({ value: a, label: t(`activity_type.${a}` as MessageKey) }))} placeholder={t('sp_form.activity_type')} />
                  )} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('sp_form.municipality')} error={err(errors.municipality?.message ?? errors.municipality_id?.message)}>
                  <Controller control={control} name="municipality_id" render={({ field }) => (
                    <Combobox
                      value={field.value || undefined}
                      onChange={(id) => {
                        const m = municipalities.data?.find((x) => x.id === id);
                        field.onChange(id);
                        if (m) setValue('municipality', `${m.code} ${m.name}`);
                      }}
                      placeholder={getValues('municipality') || t('sp_form.municipality')}
                      searchPlaceholder={t('common.search')}
                      emptyText={t('filter.no_values')}
                      options={(municipalities.data ?? []).map((m) => ({ value: m.id, label: m.name, hint: m.code }))}
                    />
                  )} />
                </Field>
                <Field label={t('sp_form.city')} error={err(errors.city?.message)}><Input {...register('city')} /></Field>
              </div>
              <div className="grid grid-cols-[1fr_8rem] gap-3">
                <Field label={t('sp_form.address')} error={err(errors.address?.message)}><Input {...register('address')} /></Field>
                <Field label={t('sp_form.postal_code')}><Input {...register('postal_code')} /></Field>
              </div>
              {row && row.status !== 'DRAFT' ? (
                <Field label={t('category.title')} hint={t('category.hint')}><SpFlags sp={row} /></Field>
              ) : <CategoryFields
                value={{ tax_regime: watch('tax_regime'), pdv_status: watch('pdv_status'), pdv_number: watch('pdv_number'), pdv_from: watch('pdv_from') }}
                onChange={(patch) => { for (const [k, v] of Object.entries(patch)) setValue(k as keyof SpForm, v as never, { shouldDirty: true }); }}
                errors={{ tax_regime: err(errors.tax_regime?.message), pdv_status: err(errors.pdv_status?.message), pdv_number: err(errors.pdv_number?.message), pdv_from: err(errors.pdv_from?.message) }}
              />}
            </>
          ) : null}
          {step === 2 ? (
            <>
              <Field label={t('sp_form.owner_name')} error={err(errors.owner_name?.message)}><Input autoFocus {...register('owner_name')} /></Field>
              <Field label={t('sp_form.jmbg')} error={err(errors.jmbg?.message)} hint={row?.jmbg_masked ? `${row.jmbg_masked} · ${t('sp_form.jmbg_saved')}` : undefined}>
                <Input inputMode="numeric" className="font-figures" autoComplete="off" {...register('jmbg')} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('sp_form.contact_email')} error={err(errors.contact_email?.message)}><Input type="email" {...register('contact_email')} /></Field>
                <Field label={t('sp_form.second_email')} error={err(errors.second_email?.message)}><Input type="email" {...register('second_email')} /></Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('sp_form.phone')}><Input type="tel" {...register('phone')} /></Field>
                <Field label={t('sp_form.home_address')}><Input {...register('home_address')} /></Field>
              </div>
            </>
          ) : null}
          {step === 3 ? (
            <>
              <Field label={t('sp_form.monthly_fee')} error={err(errors.monthly_fee?.message)}>
                <Input inputMode="decimal" className="font-figures text-right" autoFocus {...register('monthly_fee')} />
              </Field>
              <p className="text-[12.5px] text-fg-muted">{t('sp_wizard.later')}</p>
            </>
          ) : null}
          {step === 4 && row ? (
            <>
              {missing.length > 0 ? (
                <div role="alert" className="rounded-md border border-st-warning/40 bg-st-warning-bg px-3 py-2.5 text-[13px]">
                  <div className="font-medium">{t('sp_wizard.review_missing')}</div>
                  <div className="text-fg-muted">{missing.join(', ')}</div>
                </div>
              ) : <p className="text-[13.5px]">{t('sp_wizard.review_ok')}</p>}
              {row.user.state === 'NOT_INVITED' ? (
                <Field label={t('sp_wizard.review_invite')}>
                  <div className="flex gap-2">
                    <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                    <Button type="button" variant="secondary" disabled={!inviteEmail || inviteUser.isPending} onClick={() => inviteUser.mutate(inviteEmail)}>{t('sp_user.send')}</Button>
                  </div>
                </Field>
              ) : null}
            </>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * `?new` starts a draft (the first "Next" creates it and moves to `?edit=<id>`); `?edit=<id>` resumes or edits one.
 * The step is `?step=` so a reload or a shared link lands on the same page of the wizard.
 */
export function SpWizard({ open, id, step, onStep, onClose, onSaved }: { open: boolean; id: string | undefined; step: number; onStep: (step: number, id?: string) => void; onClose: () => void; onSaved?: (() => void) | undefined }) {
  const { data } = useQuery({ queryKey: ['firm', 'sp', id], queryFn: () => fetchSp(id!), enabled: open && !!id });
  if (!open) return null;
  if (id && !data) return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent title="…" footer={null}><Skeleton className="h-40 w-full" /></DialogContent></Dialog>;
  return <Body key="wizard" row={data} step={Math.min(step, !data || data.status === 'DRAFT' ? 4 : 3)} onStep={onStep} onClose={onClose} onSaved={onSaved} />;
}
