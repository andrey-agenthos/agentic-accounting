import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, FileDrop } from '@sp/ui';
import { ImageIcon } from 'lucide-react';

const LOGO_MAX_BYTES = 200 * 1024;

/**
 * A logo picked as a PNG or JPEG data URL (business 17.2.4, 19.2): a square tile with the picture or a placeholder,
 * and "Ukloni logo" once one is set. `''` means no logo. Used by the SP invoice settings and the firm profile.
 */
export function LogoField({ value, onChange, onInvalid, error, hint = 'settings.logo_pick', disabled }: {
  value: string; onChange: (dataUrl: string) => void; onInvalid: () => void; error?: string | undefined; hint?: MessageKey; disabled?: boolean;
}) {
  const t = useT();
  const pick = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > LOGO_MAX_BYTES) return onInvalid();
    const reader = new FileReader();
    reader.onload = () => onChange(String(reader.result));
    reader.readAsDataURL(file);
  };
  return (
    <Field label={t('settings.logo')} hint={t(hint)} error={error}>
      <div className="flex items-center gap-3">
        <FileDrop multiple={false} accept="image/png,image/jpeg" onFiles={pick} disabled={disabled} className="size-20 flex-none overflow-hidden rounded-lg bg-surface p-0">
          {value ? <img src={value} alt="" className="size-full object-contain p-1.5" /> : <ImageIcon className="size-7 text-fg-faint" aria-hidden />}
          <span className="sr-only">{t(value ? 'settings.logo_change' : 'settings.logo_add')}</span>
        </FileDrop>
        {value && !disabled ? <Button variant="ghost" size="sm" onClick={() => onChange('')}>{t('settings.logo_remove')}</Button> : null}
      </div>
    </Field>
  );
}
