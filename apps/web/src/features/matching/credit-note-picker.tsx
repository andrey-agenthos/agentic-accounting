import { subMoney } from '@sp/domain';
import { useT } from '@sp/messages/react';
import { Combobox, Field } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { listInvoices } from '@/api';

/** Credit notes that are not fully refunded yet: what a REFUND_OUT line can be booked against (business 17.2.5a). */
export function useRefundableCreditNotes(spId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['sp', spId, 'refundable-credit-notes'],
    queryFn: async () => (await listInvoices(spId, { first: 100, filter: { and: [{ type: { eq: 'CREDIT_NOTE' } }] } })).items
      .map((n) => ({ note: n, due: subMoney(n.amount, n.paid_amount) }))
      .filter((x) => Number(x.due) > 0),
    enabled,
  });
}

export function CreditNotePicker({ spId, value, onChange }: { spId: string; value: string | undefined; onChange: (id: string) => void }) {
  const t = useT();
  const { data = [] } = useRefundableCreditNotes(spId, true);
  return (
    <Field label={t('review.pick_credit_note')} hint={t('review.refund_hint')}>
      <Combobox
        value={value} onChange={onChange} placeholder={t('review.pick_credit_note_ph')} searchPlaceholder={t('common.search')} emptyText={t('filter.no_values')}
        options={data.map((x) => ({ value: x.note.id, label: `${x.note.number ?? x.note.id} · ${x.note.customer}`, hint: x.due }))}
      />
    </Field>
  );
}

/** The refund allocated to a credit note: the money that left, capped at what is still to be refunded. */
export function refundAmount(lineAmount: string, due: string | undefined): string {
  const paid = lineAmount.replace('-', '');
  return due && Number(due) < Number(paid) ? due : paid;
}
