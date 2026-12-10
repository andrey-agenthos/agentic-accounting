import type { TransactionDetail } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Callout, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, HelpCircle, MessageCircleQuestion, Plus, Undo2, Upload, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { askSp } from '@/api';
import { errorText } from '@/shared/error-text';

const isOpen = (line: TransactionDetail) => line.resolution === 'REVIEW' || line.resolution === 'REVIEW_NO_SUGGESTION';

/** The standard warning panel: an open line holds back this entrepreneur's obligations email. */
export function LineNotice({ line }: { line: TransactionDetail }) {
  const t = useT();
  if (!isOpen(line)) return null;
  return <Callout tone="warning">{t('firm_tx.blocks_send')}</Callout>;
}

function AlternativeCard({ icon: Icon, title, body, children }: { icon: LucideIcon; title: string; body: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-md border border-line-strong p-3">
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 size-5 flex-none text-fg-muted" aria-hidden />
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold">{title}</div>
          <p className="text-[12px] text-fg-muted">{body}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-1.5 pt-0.5 [&>button]:w-full">{children}</div>
    </div>
  );
}

/** When the suggestion is not right: the missing document is made or uploaded here, or the entrepreneur is asked. Side by side, one quick decision. */
export function LineAlternatives({ spId, line, canAsk, onCreateInvoice, onUploadInvoice, onCreateExpense }: {
  spId: string; line: TransactionDetail; canAsk: boolean;
  onCreateInvoice: () => void; onUploadInvoice: () => void; onCreateExpense: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const ask = useMutation({
    mutationFn: (on: boolean) => askSp(spId, [line.id], on),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm'] }); void qc.invalidateQueries({ queryKey: ['sp', spId] }); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  if (!isOpen(line)) return null;
  const inflow = line.direction === 'IN';
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {inflow ? (
        <AlternativeCard icon={FilePlus2} title={t('review.alt.invoice_title')} body={t('review.alt.invoice_body')}>
          <Button size="sm" variant="secondary" onClick={onCreateInvoice}><FilePlus2 />{t('review.alt.create_invoice')}</Button>
          <Button size="sm" variant="secondary" onClick={onUploadInvoice}><Upload />{t('review.alt.upload_invoice')}</Button>
        </AlternativeCard>
      ) : (
        <AlternativeCard icon={Plus} title={t('review.alt.expense_title')} body={t('review.alt.expense_body')}>
          <Button size="sm" variant="secondary" onClick={onCreateExpense}><Plus />{t('firm_tx.add_expense')}</Button>
        </AlternativeCard>
      )}
      {canAsk ? (
        <AlternativeCard icon={MessageCircleQuestion} title={t('review.alt.unsure_title')} body={t('review.alt.unsure_body')}>
          {line.ask_sp
            ? <Button size="sm" variant="secondary" disabled={ask.isPending} onClick={() => ask.mutate(false)}><Undo2 />{t('firm_tx.unask_sp')}</Button>
            : <Button size="sm" variant="secondary" disabled={ask.isPending} onClick={() => ask.mutate(true)}><HelpCircle />{t('firm_tx.ask_sp_one')}</Button>}
        </AlternativeCard>
      ) : null}
    </div>
  );
}
