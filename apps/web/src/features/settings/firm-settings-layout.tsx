import type { Permission } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Banner, cn, useIsMobile } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { listActionItems } from '@/api';
import { useTaskText } from '../attention/task-text';
import { ACTION_ITEMS_KEY, useActionSummary } from '../attention/use-action-items';
import { Link, Navigate, Outlet, useRouterState } from '@tanstack/react-router';
import { Building2, Coins, CreditCard, Inbox, Landmark, SlidersHorizontal, Users, type LucideIcon } from 'lucide-react';
import { useCan } from '../statements/use-role';

type Section = { key: string; label: MessageKey; icon: LucideIcon; permission?: Permission };

/** The second-level menu of the firm settings, in order. Each key is a route under `/settings`. */
export const FIRM_SETTINGS_SECTIONS: readonly Section[] = [
  { key: 'firm', label: 'settings.tab_firm', icon: Building2 },
  { key: 'bank', label: 'settings.tab_bank', icon: Landmark },
  { key: 'email-import', label: 'settings.tab_email_import', icon: Inbox, permission: 'email_senders:manage' },
  { key: 'subscription', label: 'settings.tab_billing', icon: CreditCard, permission: 'billing:manage' },
  { key: 'team', label: 'nav.team', icon: Users, permission: 'team:manage' },
  { key: 'credits', label: 'nav.credits', icon: Coins, permission: 'credits:read' },
  { key: 'advanced', label: 'settings.tab_advanced', icon: SlidersHorizontal, permission: 'export:firm' },
];

const linkCls = 'flex items-center gap-2.5 rounded-md text-[13.5px] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg';
const activeCls = 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent';

/** The firm-account items that are open (the "Biro" group, business 6.3.4): they have no tab in "Čeka vas", so they are listed here, each with its link. */
function AccountItems() {
  const t = useT();
  const summary = useActionSummary();
  const text = useTaskText();
  const open = !!summary.data?.groups.some((g) => g.group === 'account' && g.count > 0);
  const { data } = useQuery({ queryKey: [...ACTION_ITEMS_KEY, 'list', 'account'], queryFn: () => listActionItems({ group: 'account' }), enabled: open });
  if (!open || !data) return null;
  return (
    <div className="flex flex-none flex-col">
      {data.items.map((i) => (
        <Banner key={i.id} tone="warning" action={<Link to={i.link.to as '/settings/firm'} search={i.link.search as never}>{t('attention.account_open')}</Link>}>
          {text.title({ code: i.code, count: i.count, params: i.title_params })}
        </Banner>
      ))}
    </div>
  );
}

/**
 * `/settings`: the firm settings with their own menu (a column next to the content on desktop,
 * a scrolling row above it on phones). The main menu has one "Settings" row that lands here.
 */
export function FirmSettingsLayout() {
  const t = useT();
  const can = useCan();
  const mobile = useIsMobile();
  const current = useRouterState({ select: (s) => s.location.pathname.split('/').filter(Boolean)[1] });
  const sections = FIRM_SETTINGS_SECTIONS.filter((s) => !s.permission || can(s.permission));
  const known = FIRM_SETTINGS_SECTIONS.find((s) => s.key === current);
  // A section the role may not open (or a stale link) falls back to the first one.
  if (known && !sections.includes(known)) return <Navigate to="/settings/firm" replace />;

  const links = sections.map((s) => {
    const Icon = s.icon;
    return (
      <Link key={s.key} to={`/settings/${s.key}` as '/settings/firm'} className={cn(linkCls, mobile ? 'h-8 flex-none px-3' : 'h-9 px-2.5', current === s.key && activeCls)}>
        {mobile ? null : <Icon className="size-[16px] shrink-0" />}
        <span className="truncate">{t(s.label)}</span>
      </Link>
    );
  });

  if (mobile) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <AccountItems />
        <nav aria-label={t('settings.sections')} className="flex flex-none gap-1 overflow-x-auto border-b border-line bg-surface px-2 py-2">{links}</nav>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto"><Outlet /></div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label={t('settings.sections')} className="flex w-[220px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface px-3 py-4">
        <div className="px-2.5 pb-2 text-[15px] font-semibold">{t('nav.settings')}</div>
        {links}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"><AccountItems /><Outlet /></div>
    </div>
  );
}
