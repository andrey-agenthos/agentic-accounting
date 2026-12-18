import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sp/api-client';
import { AccessRequestSchema, CONTACT_CHANNELS, SP_COUNT_BANDS } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import { Button, Checkbox, Field, Input, Select, Textarea } from '@sp/ui';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, CircleCheck } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { submitAccessRequest } from '@/api/access';
import { AiBadge, AuthLayout } from '@/features/auth/auth-layout';
import { errorText } from '@/shared/error-text';

type Form = z.input<typeof AccessRequestSchema>;

/** The public "request access" form (business 27.4). `?sent=1` is the confirmation, the same for every outcome. */
export function RequestAccessPage({ sent }: { sent: boolean }) {
  return <AuthLayout>{sent ? <Sent /> : <RequestForm />}</AuthLayout>;
}

function Sent() {
  const { t } = useI18n();
  return (
    <div className="flex w-full max-w-sm flex-col gap-4" role="status">
      <CircleCheck className="size-9 text-st-success" aria-hidden />
      <h1 className="text-[26px] font-semibold tracking-tight">{t('access_request.sent_title')}</h1>
      <p className="text-[14px] text-fg-muted">{t('access_request.sent_body')}</p>
      <Link to="/" className="text-[14px] font-medium text-accent hover:underline">
        {t('access_request.sign_in')}
      </Link>
    </div>
  );
}

function RequestForm() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<Form>({
    resolver: zodResolver(AccessRequestSchema),
    defaultValues: {
      first_name: '',
      last_name: '',
      email: '',
      phone: '',
      firm_name: '',
      city: '',
      current_tool: '',
      contact_channel: 'PHONE',
      message: '',
      locale,
      website: '',
    },
  });
  const submit = useMutation({
    mutationFn: (f: Form) => submitAccessRequest(AccessRequestSchema.parse({ ...f, locale })),
    onSuccess: () => navigate({ to: '/request-access', search: { sent: 1 } }),
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors)
        for (const [field, key] of Object.entries(e.fieldErrors))
          setError(field as keyof Form, { message: key });
    },
  });
  const failure =
    submit.error && !(submit.error instanceof ApiError && submit.error.fieldErrors)
      ? errorText(t, submit.error)
      : undefined;
  const msg = (m: string | undefined) => (m ? t(m as MessageKey) : undefined);
  const optional = (label: string) => (
    <>
      {label} <span className="font-normal text-fg-faint">({t('access_request.optional')})</span>
    </>
  );
  const bands = SP_COUNT_BANDS.map((b) => ({
    value: b,
    label: t(`access_request.band.${b}` as MessageKey),
  }));
  const channels = CONTACT_CHANNELS.map((c) => ({
    value: c,
    label: t(`access_request.channel.${c}` as MessageKey),
  }));

  return (
    <form
      noValidate
      onSubmit={(e) => void handleSubmit((f) => submit.mutate(f))(e)}
      className="flex w-full max-w-md flex-col gap-4"
    >
      <div>
        <Link
          to="/"
          className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-fg-muted hover:text-fg"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('access_request.back_to_sign_in')}
        </Link>
        <AiBadge tone="light" className="mb-4 lg:hidden" />
        <h1 className="text-[26px] font-semibold tracking-tight">{t('access_request.title')}</h1>
        <p className="mt-1.5 text-[14px] text-fg-muted">{t('access_request.intro')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('access_request.first_name')} error={msg(errors.first_name?.message)}>
          <Input autoComplete="given-name" autoFocus {...register('first_name')} />
        </Field>
        <Field label={t('access_request.last_name')} error={msg(errors.last_name?.message)}>
          <Input autoComplete="family-name" {...register('last_name')} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('access_request.email')} error={msg(errors.email?.message)}>
          <Input type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field label={t('access_request.phone')} error={msg(errors.phone?.message)}>
          <Input type="tel" autoComplete="tel" {...register('phone')} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('access_request.firm_name')} error={msg(errors.firm_name?.message)}>
          <Input autoComplete="organization" {...register('firm_name')} />
        </Field>
        <Field label={optional(t('access_request.city'))} error={msg(errors.city?.message)}>
          <Input autoComplete="address-level2" {...register('city')} />
        </Field>
      </div>
      {/* The Field wraps the Select itself, so the label names the control. */}
      <Controller
        control={control}
        name="sp_count_band"
        render={({ field }) => (
          <Field
            label={t('access_request.sp_count_band')}
            error={msg(errors.sp_count_band?.message)}
          >
            <Select
              value={field.value}
              onValueChange={field.onChange}
              options={bands}
              placeholder={t('access_request.band_placeholder')}
            />
          </Field>
        )}
      />
      <Field
        label={optional(t('access_request.current_tool'))}
        hint={t('access_request.current_tool_hint')}
        error={msg(errors.current_tool?.message)}
      >
        <Input {...register('current_tool')} />
      </Field>
      <Controller
        control={control}
        name="contact_channel"
        render={({ field }) => (
          <Field
            label={t('access_request.contact_channel')}
            error={msg(errors.contact_channel?.message)}
          >
            <Select value={field.value} onValueChange={field.onChange} options={channels} />
          </Field>
        )}
      />
      <Field label={optional(t('access_request.message'))} error={msg(errors.message?.message)}>
        <Textarea rows={3} {...register('message')} />
      </Field>
      {/* The trap field: hidden from people and screen readers, filled in only by bots (business R-27.9). */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <Field label={t('access_request.trap')}>
          <Input tabIndex={-1} autoComplete="off" {...register('website')} />
        </Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="flex items-start gap-2.5 text-[13px] text-fg-muted">
          <Controller
            control={control}
            name="consent"
            render={({ field }) => (
              <Checkbox
                className="mt-0.5"
                checked={field.value === true}
                onCheckedChange={(c) => field.onChange(c === true ? true : undefined)}
                aria-invalid={errors.consent ? true : undefined}
              />
            )}
          />
          <span>{t('access_request.consent')}</span>
        </label>
        {errors.consent ? (
          <p role="alert" className="text-[12px] text-danger">
            {t('access_request.err_consent')}
          </p>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="text-[12px] text-danger">
          {failure}
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={submit.isPending}>
        {t('access_request.submit')}
      </Button>
      <p className="text-center text-[13px] text-fg-muted">
        {t('access_request.have_account')}{' '}
        <Link to="/" className="font-medium text-accent hover:underline">
          {t('access_request.sign_in')}
        </Link>
      </p>
    </form>
  );
}
