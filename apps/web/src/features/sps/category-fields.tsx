import { PDV_STATUSES, TAX_REGIMES, type PdvStatus, type TaxRegime } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { DatePicker, Field, Input, RadioCard, RadioGroup, RadioItem } from '@sp/ui';

export type CategoryValue = { tax_regime: TaxRegime; pdv_status: PdvStatus; pdv_number: string; pdv_from?: string };

/**
 * The two flags of business 26.1 as one block: the category as two radio cards and the PDV status below it. Choosing
 * "Mali preduzetnik" turns PDV off (R-26.1.1); the PDV number (and, in the wizard, the date) appear only in PDV.
 */
export function CategoryFields({
  value, onChange, errors, withPdvDate = true,
}: {
  value: CategoryValue;
  onChange: (patch: Partial<CategoryValue>) => void;
  errors?: Partial<Record<keyof CategoryValue, string | undefined>>;
  withPdvDate?: boolean;
}) {
  const t = useT();
  const small = value.tax_regime === 'SMALL_LUMP_SUM';
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('sp_form.tax_regime')} error={errors?.tax_regime}>
        <RadioGroup
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          value={value.tax_regime}
          onValueChange={(v) => onChange(v === 'SMALL_LUMP_SUM' ? { tax_regime: v, pdv_status: 'NOT_IN_PDV' } : { tax_regime: v as TaxRegime })}
        >
          {TAX_REGIMES.map((r) => (
            <RadioCard key={r} value={r} className="p-3">
              <span className="text-[13.5px] font-semibold">{t(`tax_regime.${r}` as MessageKey)}</span>
              <span className="text-[12.5px] text-fg-muted">{t(`tax_regime_hint.${r}` as MessageKey)}</span>
            </RadioCard>
          ))}
        </RadioGroup>
      </Field>
      <Field label={t('sp_form.pdv_status')} error={errors?.pdv_status}>
        <RadioGroup className="flex flex-wrap gap-4" value={value.pdv_status} onValueChange={(v) => onChange({ pdv_status: v as PdvStatus })}>
          {PDV_STATUSES.map((s) => (
            <label key={s} className={small && s === 'IN_PDV' ? 'flex items-center gap-2 text-[13.5px] text-fg-faint' : 'flex items-center gap-2 text-[13.5px]'}>
              <RadioItem value={s} disabled={small && s === 'IN_PDV'} />
              {t(`pdv_status.${s}` as MessageKey)}
            </label>
          ))}
        </RadioGroup>
      </Field>
      {value.pdv_status === 'IN_PDV' ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sp_form.pdv_number')} error={errors?.pdv_number}>
            <Input inputMode="numeric" className="font-figures" value={value.pdv_number} onChange={(e) => onChange({ pdv_number: e.target.value })} />
          </Field>
          {withPdvDate ? (
            <Field label={t('sp_form.pdv_from')} error={errors?.pdv_from}>
              <DatePicker value={value.pdv_from || undefined} onChange={(d) => onChange({ pdv_from: d ?? '' })} placeholder={t('sp_form.pdv_from')} />
            </Field>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
