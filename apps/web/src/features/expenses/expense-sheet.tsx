import { ApiError } from '@sp/api-client';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, ConfirmDialog, DateText, DateTimeText, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteExpense, fetchExpense, useCategories } from '@/api';
import { DetailRow, DetailSection } from '../shared/detail';
import { useCan } from '../statements/use-role';
import { useCategoryView } from './categories';
import { EXPENSE_SOURCE_STATUSES } from './definition';
import { errorText } from '@/shared/error-text';

/** Drawer of one expense (business 14.3): all fields, the links, and delete for a manual one (R-14.1). */
export function ExpenseSheet({ spId, id, onClose, onEdit, onBack }: { spId: string; id: string | undefined; onClose: () => void; onEdit: (id: string) => void; onBack?: (() => void) | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const [confirm, setConfirm] = useState(false);
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const { data: e } = useQuery({ queryKey: ['sp', spId, 'expense', id], queryFn: () => fetchExpense(spId, id!), enabled: !!id });
  const remove = useMutation({
    mutationFn: () => deleteExpense(spId, id!),
    onSuccess: () => { qc.removeQueries({ queryKey: ['sp', spId, 'expense', id] }); void qc.invalidateQueries({ queryKey: ['sp', spId] }); setConfirm(false); toast(t('expenses.deleted')); onClose(); },
    onError: (err) => { setConfirm(false); toast.error(errorText(t, err)); },
  });
  const source = e ? EXPENSE_SOURCE_STATUSES[e.source] : undefined;
  const category = e ? viewOf(e.category_id) : undefined;
  return (
    <>
      <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
        {e ? (
          <SheetContent
            onBack={onBack} backLabel={onBack ? t('common.back') : undefined}
            title={e.title}
            description={e.supplier ?? undefined}
            actions={can('expenses:write') ? <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => onEdit(e.id)}><Pencil /></Button> : undefined}
            footer={e.source === 'MANUAL' && can('expenses:delete') ? <Button variant="secondary" className="flex-1 text-danger" onClick={() => setConfirm(true)}><Trash2 />{t('expenses.delete')}</Button> : undefined}
          >
            <DetailSection>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[28px] font-semibold leading-none tracking-tight"><Money amount={e.amount} currency={e.currency} /></div>
                  {e.rate_missing ? (
                    <div className="mt-1.5"><StatusBadge tone="warning">{t('expenses.no_rate')}</StatusBadge></div>
                  ) : e.currency !== 'BAM' && e.amount_bam ? (
                    <div className="mt-1.5 text-[12.5px] text-fg-muted">≈ <Money amount={e.amount_bam} currency="BAM" /></div>
                  ) : null}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {source ? <StatusBadge tone={source.tone}>{t(source.label)}</StatusBadge> : null}
                  {category ? <StatusBadge tone={category.tone}>{category.name}</StatusBadge> : null}
                </div>
              </div>
            </DetailSection>
            <DetailSection>
              <dl>
                <DetailRow label={t('expenses.col.date')}><DateText value={e.date} /></DetailRow>
                <DetailRow label={t('expenses.col.category')}>{category?.name}</DetailRow>
                {e.supplier ? <DetailRow label={t('expenses.col.supplier')}>{e.supplier}</DetailRow> : null}
                <DetailRow label={t('expenses.detail_class')}>{t(`expense_class.${e.class}`)}</DetailRow>
                {e.statement_line_id ? <DetailRow label={t('expenses.detail_statement')}>{t('expenses.detail_statement_linked')}</DetailRow> : null}
                {e.supplier_document_id ? <DetailRow label={t('expenses.detail_document')}>{t('expenses.detail_document_linked')}</DetailRow> : null}
                {e.obligation_ids.length > 0 ? <DetailRow label={t('expenses.detail_obligations')}>{e.obligation_ids.length}</DetailRow> : null}
                <DetailRow label={t('expenses.detail_created')}><DateTimeText value={e.created_at} /></DetailRow>
              </dl>
            </DetailSection>
            {e.notes ? <DetailSection title={t('expense_form.notes')}><p className="whitespace-pre-wrap text-[13.5px]">{e.notes}</p></DetailSection> : null}
          </SheetContent>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('expenses.delete_title')}
        description={t('expenses.delete_body')}
        confirmLabel={t('expenses.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
