import type { TransactionDetail } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, HelpCircle, Plus, Undo2 } from 'lucide-react';
import { askSp } from '@/api';
import { errorText } from '@/shared/error-text';
import { DetailSection } from '../shared/detail';

/** Whose line it is and the fixes made in place: an invoice or expense from this payment, a question to the entrepreneur. */
export function LineContext({ spId, spName, line, canAsk, onCreateInvoice, onCreateExpense }: {
  spId: string; spName: string | undefined; line: TransactionDetail; canAsk: boolean;
  onCreateInvoice: () => void; onCreateExpense: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const open = line.resolution === 'REVIEW' || line.resolution === 'REVIEW_NO_SUGGESTION';
  const ask = useMutation({
    mutationFn: (on: boolean) => askSp(spId, [line.id], on),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['firm'] }); void qc.invalidateQueries({ queryKey: ['sp', spId] }); },
    onError: (e) => toast.error(errorText(t, e)),
  });
  return (
    <DetailSection title={t('firm_tx.sheet_sp')}>
      <span className="block min-w-0 truncate text-[14px] font-semibold">{spName ?? '—'}</span>
      {open ? (
        <>
          <p className="mt-2 text-[13px] text-st-warning">{t('firm_tx.blocks_send')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {line.direction === 'IN' ? (
              <Button size="sm" variant="secondary" onClick={onCreateInvoice}><FilePlus2 />{t('firm_tx.create_invoice')}</Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={onCreateExpense}><Plus />{t('firm_tx.add_expense')}</Button>
            )}
            {canAsk ? (
              line.ask_sp
                ? <Button size="sm" variant="ghost" disabled={ask.isPending} onClick={() => ask.mutate(false)}><Undo2 />{t('firm_tx.unask_sp')}</Button>
                : <Button size="sm" variant="ghost" disabled={ask.isPending} onClick={() => ask.mutate(true)}><HelpCircle />{t('firm_tx.ask_sp_one')}</Button>
            ) : null}
          </div>
          {line.direction === 'IN' ? <p className="mt-2 text-[12px] text-fg-faint">{t('firm_tx.create_invoice_hint')}</p> : null}
        </>
      ) : null}
    </DetailSection>
  );
}
