import { zodResolver } from '@hookform/resolvers/zod';
import { ApproveAndAddSchema, type EmailMessageRow, type ListInput } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, Dialog, DialogContent, Field, ListView, RadioGroup, RadioItem, StatusBadge, toast } from '@sp/ui';
import { ApiError } from '@sp/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, FileText, UserPlus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { addEmailSender, approveAndAddEmailMessage, approveEmailMessage, declineAndBlockEmailMessage, declineEmailMessage, fetchEmailIntake, listEmailMessages } from '@/api';
import { errorText } from '@/shared/error-text';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { SpCombobox } from '@/shared/sp-combobox';
import { useCan } from '../statements/use-role';
import { embeddedHeldList, emailMessagesListDef, type InboxRow } from './definition';

const reasonText = (t: ReturnType<typeof useT>, code: string | null) => (code ? t(`email_messages.reason.${code}` as MessageKey) : '');
const STATUS_TONE = { HELD: 'warning', IMPORTED: 'success', REJECTED: 'danger', DECLINED: 'muted', EXPIRED: 'muted' } as const;

/** A declined message keeps its files until `expires_at`; until then it can still be approved (business 25.4). */
const keepsFiles = (m: EmailMessageRow) => m.status === 'DECLINED' && !!m.expires_at && new Date(m.expires_at).getTime() > Date.now();

type AddForm = z.input<typeof ApproveAndAddSchema>;

/** "Odobri i dodaj pošiljaoca": the rule to add (the address, or its domain unless public) and an optional SP. `filesGone`: only the rule, there is nothing left to approve. */
function AddSenderDialog({ message, filesGone, onClose, onDone }: { message: EmailMessageRow | undefined; filesGone: boolean; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const { control, handleSubmit, reset } = useForm<AddForm>({ resolver: zodResolver(ApproveAndAddSchema), defaultValues: { kind: 'EMAIL', sp_id: null } });
  const run = useMutation({
    mutationFn: async (v: AddForm) => {
      if (filesGone) await addEmailSender({ ...v, value: v.kind === 'DOMAIN' ? message!.from_domain : message!.from_address });
      else await approveAndAddEmailMessage(message!.id, v);
    },
    onSuccess: () => { toast.success(t(filesGone ? 'email_messages.sender_added' : 'email_messages.approved_added')); reset(); onDone(); },
    onError: (e) => {
      const field = e instanceof ApiError ? Object.values(e.fieldErrors ?? {})[0] : undefined;
      toast.error(field ? t(field as MessageKey) : errorText(t, e));
    },
  });
  return (
    <Dialog open={!!message} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        title={t('email_messages.add_title')} description={t('email_messages.add_hint')}
        footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={run.isPending} onClick={() => void handleSubmit((v) => run.mutate(v))()}>{t(filesGone ? 'email_messages.add_only' : 'email_messages.add_confirm')}</Button></>}
      >
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void handleSubmit((v) => run.mutate(v))(); }}>
          <Field label={t('email_messages.add_kind')} hint={message?.domain_is_public ? t('email_messages.add_domain_public') : undefined}>
            <Controller control={control} name="kind" render={({ field }) => (
              <RadioGroup value={field.value} onValueChange={field.onChange} className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-[13.5px]"><RadioItem value="EMAIL" />{t('email_messages.add_kind_email', { value: message?.from_address ?? '' })}</label>
                <label className="flex items-center gap-2 text-[13.5px]"><RadioItem value="DOMAIN" disabled={message?.domain_is_public ?? false} />{t('email_messages.add_kind_domain', { value: message?.from_domain ?? '' })}</label>
              </RadioGroup>
            )} />
          </Field>
          <Field label={t('email_messages.add_sp')}>
            <Controller control={control} name="sp_id" render={({ field }) => (
              <SpCombobox value={field.value} onChange={field.onChange} noneLabel={t('email_messages.add_sp_none')} />
            )} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Why nothing (or nothing more) came of an imported email: one sentence for the dialog and the list. */
const importText = (t: ReturnType<typeof useT>, m: EmailMessageRow): string => {
  const note = m.import_note ?? {};
  if (m.import_state === 'IMPORTED') return t('email_messages.import.IMPORTED', { count: note.statements ?? 0, sps: (note.sp_names ?? []).join(', ') });
  const reason = m.import_state === 'FAILED' ? t(`email_messages.import_failure.${note.reason ?? 'INTERNAL'}` as MessageKey) : '';
  return t(`email_messages.import.${m.import_state!}` as MessageKey, { accounts: (note.unmatched_accounts ?? []).join(', '), reason });
};
/** The list's "Razlog": a statement that did not arrive matters more than why the message once waited. */
const rowReason = (t: ReturnType<typeof useT>, m: EmailMessageRow): string =>
  m.import_state && ['UNASSIGNED', 'NO_STATEMENT', 'FAILED'].includes(m.import_state) ? importText(t, m) : m.status === 'IMPORTED' ? '' : reasonText(t, m.reason);

/** What became of the statements in an imported email (tech 12.3). */
function ImportResult({ message }: { message: EmailMessageRow }) {
  const t = useT();
  const note = message.import_note ?? {};
  const accounts = (note.unmatched_accounts ?? []).join(', ');
  const state = message.import_state!;
  return (
    <div className="flex flex-col gap-1">
      <span>{importText(t, message)}</span>
      {state === 'IMPORTED' && accounts ? <span className="text-fg-muted">{t('email_messages.import.unmatched', { accounts })}</span> : null}
      {note.other_documents ? <span className="text-fg-muted">{t('email_messages.import.others', { count: note.other_documents })}</span> : null}
      {note.failed_documents ? <span className="text-fg-muted">{t('email_messages.import.failed_files', { count: note.failed_documents })}</span> : null}
    </div>
  );
}

function Detail({ label, children }: { label: MessageKey; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="grid grid-cols-[110px_1fr] gap-2 text-[13.5px]">
      <dt className="text-fg-faint">{t(label)}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** The message opened from the list (`?item=`): what arrived, the four decisions for held mail, and for declined mail the way back. */
function MessageDialog({ message, canDecide, onClose }: { message: EmailMessageRow | undefined; canDecide: boolean; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<'decline' | 'block' | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['firm', 'email-messages'] }); void qc.invalidateQueries({ queryKey: ['firm', 'email-intake'] }); };
  const done = (key: MessageKey) => () => { toast.success(t(key)); refresh(); setConfirm(null); onClose(); };
  // A refusal can mean the message changed meanwhile (its files are gone): show it as it is now.
  const fail = (e: unknown) => { toast.error(errorText(t, e)); refresh(); };
  const approve = useMutation({ mutationFn: () => approveEmailMessage(message!.id), onSuccess: done('email_messages.approved'), onError: fail });
  const decline = useMutation({ mutationFn: () => declineEmailMessage(message!.id), onSuccess: done('email_messages.declined'), onError: fail });
  const block = useMutation({ mutationFn: () => declineAndBlockEmailMessage(message!.id), onSuccess: done('email_messages.declined_blocked'), onError: fail });
  const held = message?.status === 'HELD';
  const kept = !!message && keepsFiles(message);
  const filesGone = message?.status === 'DECLINED' && !kept;
  const intake = useQuery({ queryKey: ['firm', 'email-intake'], queryFn: fetchEmailIntake, enabled: filesGone });
  const rules = (intake.data?.senders ?? []).filter((s) => s.value === message?.from_address || s.value === message?.from_domain);
  const blocked = rules.some((s) => s.kind === 'BLOCK');
  const canAdd = filesGone && !!intake.data && rules.length === 0 && !!message?.from_address;
  const hint = held ? 'email_messages.detail_hint' : kept ? 'email_messages.declined_kept_hint'
    : filesGone && intake.data ? (blocked ? 'email_messages.declined_gone_blocked_hint' : rules.length ? 'email_messages.declined_gone_listed_hint' : 'email_messages.declined_gone_hint') : undefined;
  const busy = approve.isPending || decline.isPending || block.isPending;
  return (
    <>
      <Dialog open={!!message && !adding} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent
          width="lg" title={message?.subject || t('email_messages.detail.no_subject')} description={hint ? t(hint) : undefined}
          footer={canDecide && canAdd ? (
            <Button variant="primary" onClick={() => setAdding(true)}><UserPlus />{t('email_messages.add_only')}</Button>
          ) : canDecide && (held || kept) ? (
            <div className="flex w-full flex-wrap justify-between gap-2">
              {held ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirm('decline')}><X />{t('email_messages.decline')}</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirm('block')}><Ban />{t('email_messages.decline_and_block')}</Button>
                </div>
              ) : null}
              <div className="ml-auto flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy} onClick={() => setAdding(true)}><UserPlus />{t('email_messages.approve_and_add')}</Button>
                <Button variant="primary" disabled={busy} onClick={() => approve.mutate()}><Check />{t('email_messages.approve_once')}</Button>
              </div>
            </div>
          ) : undefined}
        >
          {message ? (
            <dl className="flex flex-col gap-2.5">
              <Detail label="email_messages.detail.from">{message.from_address}</Detail>
              <Detail label="email_messages.detail.received"><DateText value={message.received_at} /></Detail>
              <Detail label="email_messages.detail.reason">
                <StatusBadge tone={STATUS_TONE[message.status]}>{t(`email_messages.status.${message.status}` as MessageKey)}</StatusBadge>
                {message.reason && message.status !== 'IMPORTED' ? <span className="ml-2">{reasonText(t, message.reason)}</span> : null}
              </Detail>
              {held && message.expires_at ? <Detail label="email_messages.detail.expires"><DateText value={message.expires_at} /></Detail> : null}
              {kept && message.expires_at ? <Detail label="email_messages.detail.files_deleted_on"><DateText value={message.expires_at} /></Detail> : null}
              <Detail label="email_messages.detail.files">
                {message.attachments.length === 0 ? <span className="text-fg-faint">{t('email_messages.detail.no_files')}</span> : (
                  <ul className="flex flex-col gap-1">
                    {message.attachments.map((a) => <li key={a.filename} className="flex items-center gap-1.5"><FileText className="size-4 text-fg-faint" />{a.filename}<span className="text-fg-faint">{Math.max(1, Math.round(a.size / 1024))} KB</span></li>)}
                  </ul>
                )}
              </Detail>
              {message.import_state ? <Detail label="email_messages.detail.import"><ImportResult message={message} /></Detail> : null}
            </dl>
          ) : null}
        </DialogContent>
      </Dialog>
      <AddSenderDialog message={adding ? message : undefined} filesGone={filesGone} onClose={() => setAdding(false)} onDone={() => { setAdding(false); refresh(); onClose(); }} />
      <ConfirmDialog
        open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null); }} destructive pending={decline.isPending || block.isPending}
        title={t(confirm === 'block' ? 'email_messages.block_confirm_title' : 'email_messages.decline_confirm_title')}
        description={confirm === 'block' ? t('email_messages.block_confirm_body', { from: message?.from_address ?? '' }) : t('email_messages.decline_confirm_body')}
        confirmLabel={t(confirm === 'block' ? 'email_messages.decline_and_block' : 'email_messages.decline')} cancelLabel={t('common.cancel')}
        onConfirm={() => (confirm === 'block' ? block.mutate() : decline.mutate())}
      />
    </>
  );
}

/** "Pristigla pošta" (business 25.9): the mail that reached the firm address. The open message is `?item=`. */
/** `embedded` is "Čeka vas": only the held mail, under the hub's own header and tabs. */
export type EmbeddedInbox = { tabs: ReactNode };
export function EmailInboxPage({ search, onSearch, embedded }: { search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void; embedded?: EmbeddedInbox }) {
  const t = useT();
  const canDecide = useCan()('email_messages:decide');
  const [seen, setSeen] = useState<Record<string, EmailMessageRow>>({});
  const fetchPage = async (input: ListInput) => {
    const page = await listEmailMessages(embedded ? { ...input, filter: { and: [...(input.filter?.and ?? []), { status: { eq: 'HELD' } }] } } : input);
    setSeen((prev) => ({ ...prev, ...Object.fromEntries(page.items.map((m) => [m.id, m])) }));
    return { ...page, items: page.items.map((m): InboxRow => ({ ...m, reason_text: rowReason(t, m) })) };
  };
  return (
    <>
      <ListView
        definition={embedded ? embeddedHeldList : emailMessagesListDef}
        tabs={embedded?.tabs}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={fetchPage}
        queryScope={['firm', 'email-messages', embedded ? 'held' : 'all']}
        onOpenRow={(r) => onSearch({ item: r.id })}
      />
      <MessageDialog message={search.item ? seen[search.item] : undefined} canDecide={canDecide} onClose={() => onSearch({ item: undefined })} />
    </>
  );
}
