import { useT } from '@sp/messages/react';
import { Money, Tooltip } from '@sp/ui';

/**
 * "Iznos" (business 28.13.4, R-28.23): the unpaid sum the task puts at risk. With no statement the income tax is unknown, so
 * the sum is only the known part and carries "+" with a hint; a task with nothing at stake shows a dash.
 */
export function TaskAmount({ amount, partial }: { amount: string | null; partial: boolean }) {
  const t = useT();
  if (amount === null) return <span className="text-fg-faint">–</span>;
  if (!partial) return <Money amount={amount} />;
  return (
    <Tooltip content={t('attention.amount_partial_hint')}>
      <span className="inline-flex items-baseline gap-1"><Money amount={amount} /><span className="font-figures text-fg-muted">+</span></span>
    </Tooltip>
  );
}
