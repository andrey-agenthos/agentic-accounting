import { isInPdv, isSmallSp, type PdvStatus, type TaxRegime } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { StatusBadge, Tooltip } from '@sp/ui';

/**
 * The two flags of an SP (business 26.1, R-26.1.0) as chips: "Mali" or "Veći", plus "PDV" when in PDV. Used wherever an
 * SP is named with its details: the SP header, the Preduzetnici list and the monthly overview.
 */
export function SpFlags({ sp }: { sp: { tax_regime: TaxRegime; pdv_status: PdvStatus } }) {
  const t = useT();
  const small = isSmallSp(sp);
  return (
    <span className="inline-flex items-center gap-1">
      <Tooltip content={t(small ? 'sp_flag.small_hint' : 'sp_flag.standard_hint')}>
        <span><StatusBadge tone={small ? 'neutral' : 'info'}>{t(small ? 'sp_flag.small' : 'sp_flag.standard')}</StatusBadge></span>
      </Tooltip>
      {isInPdv(sp) ? (
        <Tooltip content={t('sp_flag.pdv_hint')}>
          <span><StatusBadge tone="sent">{t('sp_flag.pdv')}</StatusBadge></span>
        </Tooltip>
      ) : null}
    </span>
  );
}
