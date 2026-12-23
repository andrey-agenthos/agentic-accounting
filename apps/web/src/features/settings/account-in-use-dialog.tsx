import { encodeChips, INVOICE_STATUS_VALUES, type BankAccountUse, type SpBankAccount } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, Figure } from '@sp/ui';
import { Link } from '@tanstack/react-router';
import { accountNumberOf } from '@/shared/bank-account';

type Account = Pick<SpBankAccount, 'id' | 'kind' | 'iban' | 'account_number' | 'bank_name' | 'is_active'>;

/** Why an SP account cannot be deleted (business 19.3): what uses it, each opened as a filtered list, and the way out. */
export function AccountInUseDialog({ spId, account, use, pending, onDeactivate, onClose }: {
  spId: string; account: Account; use: BankAccountUse; pending: boolean; onDeactivate: () => void; onClose: () => void;
}) {
  const t = useT();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="md"
        title={t('settings.bank_in_use_title')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
            {account.is_active ? <Button variant="primary" disabled={pending} onClick={onDeactivate}>{t('settings.bank_deactivate')}</Button> : null}
          </>
        }
      >
        <div className="flex flex-col gap-4 text-[14px]">
          <p className="font-medium">{account.bank_name ? `${account.bank_name} · ` : null}<Figure>{accountNumberOf(account)}</Figure></p>
          {use.statements > 0 ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-fg-muted">{t('settings.bank_in_use_statements', { count: use.statements })}</p>
              <Button variant="secondary" size="sm" asChild>
                <Link to="/sp/$spId/statement-files" params={{ spId }} search={{ filter: encodeChips([{ field: 'account_number', op: 'in', value: use.statement_accounts }]) }}>{t('settings.bank_open_statements', { count: use.statements })}</Link>
              </Button>
            </div>
          ) : null}
          {use.invoices > 0 ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-fg-muted">{t('settings.bank_in_use_invoices', { count: use.invoices })}</p>
              <Button variant="secondary" size="sm" asChild>
                <Link to="/sp/$spId/invoices" params={{ spId }} search={{ filter: encodeChips([{ field: 'payment_account_id', op: 'in', value: [account.id] }, { field: 'status', op: 'in', value: INVOICE_STATUS_VALUES.filter((s) => s !== 'DRAFT') }]) }}>{t('settings.bank_open_invoices', { count: use.invoices })}</Link>
              </Button>
            </div>
          ) : null}
          <p className="text-fg-muted">{t(account.is_active ? 'settings.bank_in_use_inactive' : 'settings.bank_in_use_already_inactive')}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
