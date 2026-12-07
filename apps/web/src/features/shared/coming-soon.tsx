import { useT } from '@sp/messages/react';
import { Hammer } from 'lucide-react';

export function ComingSoon() {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-hover text-fg-faint"><Hammer className="size-5" /></div>
      <div className="text-[15px] font-semibold">{t('shell.coming_soon')}</div>
      <p className="max-w-xs text-[13px] text-fg-muted">{t('shell.coming_soon_body')}</p>
    </div>
  );
}
