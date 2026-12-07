import { ApiError } from '@sp/api-client';
import { INCOME_BOOK_COLUMNS } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, DateTimeText, Figure, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { fetchIncomeEntry, stornoIncomeEntry } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { INCOME_SOURCE_STATUSES } from './definition';

/** Drawer of one entry (business 13.5): amounts by column, where it came from, and the storno action. */
export function EntrySheet({ spId, id, onClose, onEdit }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { data: entry } = useQuery({ queryKey: ['sp', spId, 'income-entry', id], queryFn: () => fetchIncomeEntry(spId, id!), enabled: !!id });
  const storno = useMutation({
    mutationFn: () => stornoIncomeEntry(spId, id!),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); setConfirm(false); toast(t('income_book.stornoed')); },
    onError: (e) => { setConfirm(false); toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')); },
  });
  const active = entry?.status === 'ACTIVE';
  // An entry made from a bank line is undone through the line's decision (business 13.4), never from the book.
  const canStorno = active && entry.source !== 'STATEMENT';
  const source = entry ? INCOME_SOURCE_STATUSES[entry.source] : undefined;
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {entry ? (
          <SheetContent
            title={<Figure>{t('income_book.entry_title', { number: entry.entry_number, year: entry.year })}</Figure>}
            description={entry.description}
            actions={active ? <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(entry.id)}><Pencil /></Button> : undefined}
            footer={canStorno ? <Button variant="secondary" className="flex-1 text-danger" onClick={() => setConfirm(true)}><Trash2 />{t('income_book.storno')}</Button> : undefined}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div className={active ? 'text-[28px] font-semibold leading-none tracking-tight' : 'text-[28px] font-semibold leading-none tracking-tight text-fg-faint line-through'}>
                  <Money amount={entry.total} />
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {source ? <StatusBadge tone={source.tone}>{t(source.label)}</StatusBadge> : null}
                  {!active ? <StatusBadge tone="muted">{t('income_status.storno')}</StatusBadge> : null}
                </div>
              </div>
            </DetailSection>
            <DetailSection>
              <dl>
                <DetailRow label={t('income_book.col.date')}><DateText value={entry.posted_at} /></DetailRow>
                {INCOME_BOOK_COLUMNS.filter((c) => Number(entry[c]) > 0).map((c) => (
                  <DetailRow key={c} label={t(`income_book.col.${c}`)}><Money amount={entry[c]} /></DetailRow>
                ))}
                {entry.customer ? <DetailRow label={t('income_book.col.customer')}>{entry.customer}</DetailRow> : null}
                {entry.invoice_number ? <DetailRow label={t('income_book.detail_invoice')}><Figure>{entry.invoice_number}</Figure></DetailRow> : null}
                {entry.statement_line_id ? <DetailRow label={t('income_book.detail_statement')}>{t('income_book.detail_statement_linked')}</DetailRow> : null}
                <DetailRow label={t('income_book.detail_created')}>
                  {entry.created_by_system ? t('income_book.created_by_system') : <DateTimeText value={entry.created_at} />}
                </DetailRow>
                {entry.storno_at ? <DetailRow label={t('income_book.detail_stornoed')}><DateTimeText value={entry.storno_at} /></DetailRow> : null}
              </dl>
            </DetailSection>
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('income_book.storno_title')}
        description={t('income_book.storno_body')}
        confirmLabel={t('income_book.storno')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={storno.isPending}
        onConfirm={() => storno.mutate()}
      />
    </>
  );
}
