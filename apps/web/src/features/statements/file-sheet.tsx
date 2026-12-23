import { ApiError } from '@sp/api-client';
import type { StatementDetail } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Callout, Code, ConfirmDialog, DateText, Money, NumberText, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookCheck, Check, Copy, Info, Scale, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { bookStatement, countStatementWithDuplicate, deleteStatement, fetchStatement, resolveStatementWarning } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { STATEMENT_STATUS } from './files-definition';
import { useCan } from './use-role';
import { errorText } from '@/shared/error-text';

const SUMMARY_ORDER = ['AUTO', 'CONFIRMED', 'MANUAL', 'REVIEW', 'REVIEW_NO_SUGGESTION', 'SKIPPED_OVERLAP', 'IGNORED'] as const;

export function StatementFileSheet({ spId, id, onClose }: { spId: string; id: string | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const [confirm, setConfirm] = useState<'book' | 'delete' | 'both' | null>(null);
  const { data: s } = useQuery({ queryKey: ['sp', spId, 'statement', id], queryFn: () => fetchStatement(spId, id!), enabled: !!id });
  const done = (message?: MessageKey) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); if (message) toast.success(t(message)); setConfirm(null); };
  const fail = (e: unknown) => { toast.error(errorText(t, e)); setConfirm(null); };
  const book = useMutation({ mutationFn: (row: StatementDetail) => bookStatement(spId, row.id, row.version), onSuccess: (r) => done(r.status === 'BOOKED' ? 'statement_files.booked' : 'statement_files.checking'), onError: fail });
  const both = useMutation({ mutationFn: () => countStatementWithDuplicate(spId, id!), onSuccess: () => done('statement_files.checking'), onError: fail });
  const remove = useMutation({ mutationFn: () => deleteStatement(spId, id!), onSuccess: () => { done('statement_files.deleted'); onClose(); }, onError: fail });
  const resolve = useMutation({ mutationFn: (index: number) => resolveStatementWarning(spId, id!, index), onSuccess: () => done(), onError: fail });
  const manage = can('statements:manage');
  const status = s ? STATEMENT_STATUS[s.status] : undefined;
  const balanced = s ? s.balance_diff === '0.00' : true;
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {s ? (
          <SheetContent
            title={s.statement_number ? t('statement_files.sheet_title', { number: s.statement_number }) : s.file_name}
            description={<><DateText value={s.period_from} /> – <DateText value={s.period_to} /></>}
            footer={
              manage && (s.status === 'PARSED' || s.status === 'BOOKED') ? (
                <>
                  <Button variant="ghost" onClick={() => setConfirm('delete')}><Trash2 />{t('statement_files.delete')}</Button>
                  {/* A statement books itself; the button is for one that could not (business 12.1.8). */}
                  {s.status === 'PARSED' ? <Button className="flex-1" disabled={!s.bookable || book.isPending} onClick={() => setConfirm('book')}><BookCheck />{t('statement_files.book')}</Button> : null}
                </>
              ) : undefined
            }
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[12px] text-fg-muted">{t('statement_files.closing')}</div>
                  <div className="text-[26px] font-semibold leading-tight"><Money amount={s.closing_balance} currency={s.currency} /></div>
                </div>
                {status ? <StatusBadge tone={status.tone}>{t(status.label)}</StatusBadge> : null}
              </div>
              {s.status === 'PARSED' ? (
                <Callout tone="warning" className="mt-3">{t(s.blocked_by ? `statement_files.blocked.${s.blocked_by}` : 'statement_files.blocked.NONE')}</Callout>
              ) : null}
            </DetailSection>
            {s.duplicates.length > 0 ? (
              <DetailSection icon={Copy} title={t('statement_files.duplicates')}>
                <ul className="space-y-2">
                  {s.duplicates.map((d) => (
                    <li key={d.statement_id} className="flex items-start justify-between gap-3 rounded-md border border-line bg-subtle p-3">
                      <div className="min-w-0 text-[13px]">
                        <div className="font-medium">{d.statement_number ? t('statement_files.sheet_title', { number: d.statement_number }) : d.file_name}</div>
                        <div className="mt-0.5 text-fg-muted"><DateText value={d.period_from} /> – <DateText value={d.period_to} /></div>
                        <div className="mt-0.5 truncate text-fg-muted">{d.file_name}</div>
                        <div className="mt-0.5 text-fg-muted">{t(`statement_files.duplicate.${d.kind}`)}</div>
                      </div>
                      {STATEMENT_STATUS[d.status] ? <StatusBadge tone={STATEMENT_STATUS[d.status]!.tone}>{t(STATEMENT_STATUS[d.status]!.label)}</StatusBadge> : null}
                    </li>
                  ))}
                </ul>
                {manage ? <Button className="mt-3" size="sm" variant="secondary" onClick={() => setConfirm('both')}>{t('statement_files.count_both')}</Button> : null}
              </DetailSection>
            ) : null}
            <DetailSection icon={Scale} title={t('statement_files.balance')}>
              <dl>
                <DetailRow label={t('statement_files.opening')}><Money amount={s.opening_balance} currency={s.currency} /></DetailRow>
                <DetailRow label={t('statement_files.col.in')}><Money amount={s.total_in} currency={s.currency} /></DetailRow>
                <DetailRow label={t('statement_files.col.out')}><Money amount={s.total_out} currency={s.currency} /></DetailRow>
                <DetailRow label={t('statement_files.closing')}><Money amount={s.closing_balance} currency={s.currency} /></DetailRow>
                <DetailRow label={t('statement_files.diff')}>
                  {balanced ? <StatusBadge tone="success">{t('statement_files.balanced')}</StatusBadge> : <StatusBadge tone="danger"><Money amount={s.balance_diff} currency={s.currency} /></StatusBadge>}
                </DetailRow>
              </dl>
            </DetailSection>
            <DetailSection icon={Info} title={t('statement_files.details')}>
              <dl>
                <DetailRow label={t('statement_files.col.bank')}>{s.bank_name || '—'}</DetailRow>
                <DetailRow label={t('statement_files.col.account')}><Code>{s.account_number}</Code></DetailRow>
                <DetailRow label={t('statement_files.col.lines')}><NumberText value={s.line_count} /></DetailRow>
                {SUMMARY_ORDER.filter((k) => (s.summary[k] ?? 0) > 0).map((k) => (
                  <DetailRow key={k} label={t(`resolution.${k}` as MessageKey)}><NumberText value={s.summary[k] ?? 0} /></DetailRow>
                ))}
              </dl>
            </DetailSection>
            {s.warnings.length > 0 ? (
              <DetailSection icon={TriangleAlert} title={t('statement_files.warnings')}>
                <ul className="space-y-2">
                  {s.warnings.map((w) => (
                    <li key={w.index} className="flex items-start justify-between gap-3 rounded-md border border-line bg-subtle p-3">
                      <div className="min-w-0 text-[13px]">
                        <div className="font-medium">{t(`statement_files.warning.${w.code}` as MessageKey)}</div>
                        {w.detail ? <div className="mt-0.5 text-fg-muted">{w.detail}</div> : null}
                      </div>
                      {w.resolved ? <StatusBadge tone="success">{t('statement_files.warning_resolved')}</StatusBadge> : manage && s.status === 'PARSED' ? (
                        <Button size="sm" variant="secondary" disabled={resolve.isPending} onClick={() => resolve.mutate(w.index)}><Check />{t('statement_files.resolve')}</Button>
                      ) : <StatusBadge tone="warning">{t('statement_files.warning_open')}</StatusBadge>}
                    </li>
                  ))}
                </ul>
              </DetailSection>
            ) : null}
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={confirm === 'book'} onOpenChange={(o) => !o && setConfirm(null)} pending={book.isPending}
        title={t('statement_files.book_title')} description={t('statement_files.book_body')}
        confirmLabel={t('statement_files.book')} cancelLabel={t('common.cancel')} onConfirm={() => s && book.mutate(s)}
      />
      <ConfirmDialog
        open={confirm === 'both'} onOpenChange={(o) => !o && setConfirm(null)} pending={both.isPending}
        title={t('statement_files.count_both_title')} description={t('statement_files.count_both_body')}
        confirmLabel={t('statement_files.count_both')} cancelLabel={t('common.cancel')} onConfirm={() => both.mutate()}
      />
      <ConfirmDialog
        open={confirm === 'delete'} onOpenChange={(o) => !o && setConfirm(null)} pending={remove.isPending} destructive
        title={t('statement_files.delete_title')} description={t(s?.status === 'BOOKED' ? 'statement_files.delete_booked_body' : 'statement_files.delete_body')}
        confirmLabel={t('statement_files.delete')} cancelLabel={t('common.cancel')} onConfirm={() => remove.mutate()}
      />
    </>
  );
}
