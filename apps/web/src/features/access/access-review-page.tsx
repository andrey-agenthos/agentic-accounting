import { zodResolver } from '@hookform/resolvers/zod';
import {
  AccessDecideSchema,
  type AccessDecision,
  type AccessDecisionResult,
  type AccessRequestStatus,
  type AccessReview,
} from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { formatDate } from '@sp/domain';
import {
  Banner,
  Button,
  DateTimeText,
  Field,
  Input,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
  type StatusTone,
} from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { decideAccessRequest, previewAccessReview } from '@/api/access';
import { AuthLayout } from '@/features/auth/auth-layout';
import { errorText } from '@/shared/error-text';

const STATUS_TONE: Record<AccessRequestStatus, StatusTone> = {
  PENDING: 'warning',
  APPROVED: 'info',
  DECLINED: 'danger',
  REGISTERED: 'success',
};
/** The buttons each state allows (tech spec 15 §15.6). */
const ACTIONS: Record<AccessRequestStatus, AccessDecision[]> = {
  PENDING: ['APPROVE', 'DECLINE'],
  APPROVED: ['NEW_LINK', 'DECLINE'],
  DECLINED: ['APPROVE'],
  REGISTERED: [],
};
const ACTION_LABEL: Record<AccessDecision, MessageKey> = {
  APPROVE: 'access_review.approve',
  DECLINE: 'access_review.decline',
  NEW_LINK: 'access_review.new_link',
};
const ACTION_DONE: Record<AccessDecision, MessageKey> = {
  APPROVE: 'access_review.approved',
  DECLINE: 'access_review.declined',
  NEW_LINK: 'access_review.link_reissued',
};

const NoteSchema = AccessDecideSchema.pick({ note: true });
type NoteForm = z.input<typeof NoteSchema>;

/**
 * The operator's page for one request (business 27.6). The link is the credential; opening it changes nothing, and
 * every change is a click on a button here (a POST), so mail scanners that open links cannot approve.
 */
export function AccessReviewPage({ token }: { token: string | undefined }) {
  const t = useT();
  const review = useQuery({
    queryKey: ['access-review', token],
    queryFn: () => previewAccessReview(token!),
    enabled: !!token,
    retry: false,
  });
  if (token && review.isPending)
    return (
      <AuthLayout>
        <Skeleton className="h-96 w-full max-w-md" />
      </AuthLayout>
    );
  if (!token || !review.data) {
    return (
      <AuthLayout>
        <div className="flex w-full max-w-sm flex-col gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">
            {t('access_review.invalid_title')}
          </h1>
          <p className="text-[14px] text-fg-muted">{t('access_review.invalid_body')}</p>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout>
      <Review token={token} data={review.data} />
    </AuthLayout>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(7rem,38%)_1fr] gap-3 py-1.5">
      <dt className="text-[13px] text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words text-[14px]">{children}</dd>
    </div>
  );
}

function Review({ token, data }: { token: string; data: AccessReview }) {
  const t = useT();
  const qc = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<NoteForm>({
    resolver: zodResolver(NoteSchema),
    defaultValues: { note: data.operator_note ?? '' },
  });
  const decide = useMutation({
    mutationFn: (v: { action: AccessDecision; note: string | undefined }) =>
      decideAccessRequest({ token, action: v.action, note: v.note }),
    onSuccess: (r: AccessDecisionResult, v) => {
      const { signup_link: _link, ...rest } = r;
      qc.setQueryData(['access-review', token], rest);
      toast.success(t(ACTION_DONE[v.action]));
    },
    onError: (e) => toast.error(errorText(t, e)),
  });
  const run = (action: AccessDecision) =>
    void handleSubmit((f) => decide.mutate({ action, note: f.note }))();
  // The sign-up link exists only in the answer of the click that made it; it is never stored readable.
  const link =
    decide.data?.signup_link && data.status === 'APPROVED' ? decide.data.signup_link : null;
  const copy = () => {
    if (link)
      void navigator.clipboard
        ?.writeText(link)
        .then(() => toast.success(t('access_review.copied')));
  };
  const dash = (v: string | null) => v || '–';
  const readOnly = data.status === 'REGISTERED';

  return (
    <div className="flex w-full max-w-lg flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">{t('access_review.title')}</h1>
          <p className="mt-0.5 text-[13px] text-fg-muted">
            {t('access_review.received')} <DateTimeText value={data.created_at} />
          </p>
        </div>
        <StatusBadge tone={STATUS_TONE[data.status]}>
          {t(`access_review.status.${data.status}` as MessageKey)}
        </StatusBadge>
      </div>

      {data.previous_declined_at ? (
        <Banner tone="warning" className="rounded-md border">
          {t('access_review.previous_declined', { date: formatDate(data.previous_declined_at) })}
        </Banner>
      ) : null}

      <dl className="divide-y divide-line rounded-lg border border-line bg-surface px-4 py-1">
        <Row label={t('access_review.name')}>
          {data.first_name} {data.last_name}
        </Row>
        <Row label={t('access_request.firm_name')}>{data.firm_name}</Row>
        <Row label={t('access_request.email')}>
          <a className="text-accent hover:underline" href={`mailto:${data.email}`}>
            {data.email}
          </a>
        </Row>
        <Row label={t('access_request.phone')}>
          <a
            className="font-mono text-accent hover:underline"
            href={`tel:${data.phone.replace(/[^0-9+]/g, '')}`}
          >
            {data.phone}
          </a>
        </Row>
        <Row label={t('access_request.contact_channel')}>
          {t(`access_request.channel.${data.contact_channel}` as MessageKey)}
        </Row>
        <Row label={t('access_request.city')}>{dash(data.city)}</Row>
        <Row label={t('access_request.sp_count_band')}>
          {t(`access_request.band.${data.sp_count_band}` as MessageKey)}
        </Row>
        <Row label={t('access_request.current_tool')}>{dash(data.current_tool)}</Row>
        <Row label={t('access_request.message')}>
          <span className="whitespace-pre-wrap">{dash(data.message)}</span>
        </Row>
        {data.decided_at ? (
          <Row label={t('access_review.decided_at')}>
            <DateTimeText value={data.decided_at} />
          </Row>
        ) : null}
        {data.registered_at ? (
          <Row label={t('access_review.registered_at')}>
            <DateTimeText value={data.registered_at} />
          </Row>
        ) : null}
      </dl>

      {link ? (
        <section
          className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
          aria-live="polite"
        >
          <h2 className="text-[14px] font-semibold">{t('access_review.link_title')}</h2>
          <p className="text-[13px] text-fg-muted">{t('access_review.link_hint')}</p>
          <div className="flex flex-wrap gap-2">
            <Input
              readOnly
              value={link}
              className="min-w-0 flex-1 basis-[16rem] font-mono text-[12.5px]"
              onFocus={(e) => e.currentTarget.select()}
              aria-label={t('access_review.link_title')}
            />
            <Button variant="secondary" onClick={copy}>
              <Copy className="size-4" aria-hidden />
              {t('access_review.copy')}
            </Button>
          </div>
          {data.signup_expires_at ? (
            <p className="text-[12px] text-fg-faint">
              {t('access_review.link_expires', { date: formatDate(data.signup_expires_at) })}
            </p>
          ) : null}
        </section>
      ) : null}

      {readOnly ? (
        <>
          {data.operator_note ? (
            <dl>
              <Row label={t('access_review.note')}>
                <span className="whitespace-pre-wrap">{data.operator_note}</span>
              </Row>
            </dl>
          ) : null}
          <p className="text-[13px] text-fg-muted">{t('access_review.registered_readonly')}</p>
        </>
      ) : (
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
          <Field
            label={t('access_review.note')}
            hint={t('access_review.note_hint')}
            error={errors.note?.message ? t(errors.note.message as MessageKey) : undefined}
          >
            <Textarea rows={3} {...register('note')} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {ACTIONS[data.status].map((action) => (
              <Button
                key={action}
                type="button"
                variant={action === 'DECLINE' ? 'secondary' : 'primary'}
                disabled={decide.isPending}
                onClick={() => run(action)}
              >
                {t(ACTION_LABEL[action])}
              </Button>
            ))}
          </div>
        </form>
      )}
    </div>
  );
}
