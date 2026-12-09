import { useT } from '@sp/messages/react';
import { Button } from '@sp/ui';
import { Link, useRouterState } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';

/**
 * The one deliberate way from a firm page into an SP workspace (tech spec 11.15, UI-09). It passes the firm page as router state,
 * so the workspace can offer the way back.
 */
export function OpenSpLink({ spId, className }: { spId: string; className?: string }) {
  const t = useT();
  const from = useRouterState({ select: (s) => s.location.href });
  return (
    <Button asChild variant="secondary" className={className}>
      <Link to="/sp/$spId/$section" params={{ spId, section: 'dashboard' }} state={{ from } as never}>{t('sp_panel.open_sp')}<ArrowRight /></Link>
    </Button>
  );
}
