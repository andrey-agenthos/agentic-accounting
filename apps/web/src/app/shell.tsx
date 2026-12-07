import type { Me } from '@sp/contracts';
import { formatDate } from '@sp/domain';
import type { MessageKey } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Banner, Button, Combobox, Sheet, SheetContent, cn, useIsMobile } from '@sp/ui';
import { Link, Outlet, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { LogOut, Menu, Moon, MoreHorizontal, Sun } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { signOut } from '@/api/auth';
import { useState } from 'react';
import { listSwitcherSps, type SwitcherSp } from '@/api';
import { useQuery } from '@tanstack/react-query';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { FIRM_NAV, SP_NAV, TAB_KEYS, type NavItem } from './nav';
import { useTheme } from './theme';

const LAST_SP = 'sp.lastSp';
const lastSp = (): string | null => {
  try {
    return window.localStorage.getItem(LAST_SP);
  } catch {
    return null;
  }
};

function useMe() {
  return useQueryClient().getQueryData<Me | null>(['me']);
}

/** Every SP the user may open; the same query backs the switcher and the current-SP lookup. */
function useSwitcherSps() {
  const spId = useMe()?.active?.sp_id ?? null;
  return useQuery({ queryKey: ['firm', 'sps', 'switcher', spId], queryFn: () => listSwitcherSps(spId), staleTime: 60_000 });
}

function useCurrentSp(): SwitcherSp | undefined {
  const params = useParams({ strict: false }) as { spId?: string };
  const { data: sps = [] } = useSwitcherSps();
  const id = params.spId ?? lastSp();
  if (params.spId) {
    try {
      window.localStorage.setItem(LAST_SP, params.spId);
    } catch {
      /* ignore */
    }
  }
  return sps.find((s) => s.id === id) ?? sps[0];
}

/** The red banner of an SP over the limit, on every screen of that SP (business 22.2). Firm-wide screens have none. */
function OverLimitBanner({ sp }: { sp: SwitcherSp | undefined }) {
  const t = useT();
  const spPath = useRouterState({ select: (s) => s.location.pathname.startsWith('/sp/') });
  const spUser = useMe()?.active?.role === 'SP_USER';
  if (!sp?.over_limit_since || !(spPath || spUser)) return null;
  return (
    <Banner tone="danger" action={<Link to="/sp/$spId/over-limit" params={{ spId: sp.id }}>{t('over_limit.banner_link')}</Link>}>
      {t('over_limit.banner', { date: formatDate(sp.over_limit_since) })}
    </Banner>
  );
}

function useActiveSegment() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const parts = path.split('/').filter(Boolean);
  return parts[0] === 'sp' ? parts[2] : parts[0];
}

function NavLink({ item, spId, onNavigate }: { item: NavItem; spId: string; onNavigate?: () => void }) {
  const t = useT();
  const active = useActiveSegment() === item.segment;
  const Icon = item.icon;
  const cls = cn(
    'group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg',
    active && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent',
  );
  const inner = (
    <>
      <Icon className="size-[17px] shrink-0" />
      <span className="truncate">{t(item.label)}</span>
      {!item.ready ? <span className="ml-auto rounded bg-hover px-1.5 py-px text-[10.5px] font-medium text-fg-faint">{t('shell.coming_soon')}</span> : null}
    </>
  );
  if (item.to === 'firm') {
    return <Link to={`/${item.segment}` as '/overview'} className={cls} onClick={onNavigate}>{inner}</Link>;
  }
  return (
    <Link to="/sp/$spId/$section" params={{ spId, section: item.segment }} className={cls} onClick={onNavigate}>
      {inner}
    </Link>
  );
}

function SpSwitcher({ spId }: { spId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const segment = useActiveSegment();
  const { data: sps = [] } = useSwitcherSps();
  const options = sps.map((s) => ({ value: s.id, label: s.name, hint: s.owner_name }));
  return (
    <Combobox
      options={options}
      value={spId}
      onChange={(id) => void navigate({ to: '/sp/$spId/$section', params: { spId: id, section: segment && SP_NAV.some((n) => n.segment === segment) ? segment : 'dashboard' } })}
      placeholder={t('shell.switch_sp')}
      searchPlaceholder={t('shell.search_sp')}
      emptyText={t('shell.no_sp')}
    />
  );
}

function Brand() {
  const t = useT();
  return (
    <div className="flex items-center gap-2.5 px-1">
      <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-fg">
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d="M6 19V5h6.2a3.6 3.6 0 0 1 0 7.2H6" /></svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[13.5px] font-semibold">{t('app.name')}</div>
        <div className="truncate text-[11.5px] text-fg-faint">{t('app.firm')}</div>
      </div>
    </div>
  );
}

function Prefs({ className }: { className?: string }) {
  const t = useT();
  const { locale, setLocale } = useI18n();
  const { theme, toggle } = useTheme();
  const qc = useQueryClient();
  return (
    <div className={cn('flex items-center gap-1', className)}>
      <Button variant="ghost" size="sm" className="font-medium" onClick={() => setLocale(locale === 'ba' ? 'en' : 'ba')} aria-label={t('shell.language')}>
        {locale === 'ba' ? 'BA' : 'EN'}
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={toggle} aria-label={t('shell.theme')}>
        {theme === 'dark' ? <Sun /> : <Moon />}
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label={t('shell.sign_out')} onClick={() => void signOut().then(() => { qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' }); qc.setQueryData(['me'], null); })}>
        <LogOut />
      </Button>
    </div>
  );
}

function NavBody({ sp, onNavigate }: { sp: SwitcherSp | undefined; onNavigate?: () => void }) {
  const t = useT();
  const role = useMe()?.active?.role;
  const spId = sp?.id ?? '';
  const visible = (i: NavItem) => !i.roles || (role && i.roles.includes(role));
  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-2" aria-label={t('nav.menu')}>
      {role === 'SP_USER' ? null : <div className="flex flex-col gap-0.5">
        <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-faint">{t('nav.firm')}</div>
        {FIRM_NAV.filter(visible).map((i) => <NavLink key={i.key} item={i} spId={spId} {...(onNavigate ? { onNavigate } : {})} />)}
      </div>}
      <div className="flex flex-col gap-0.5">
        <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-faint">{t('nav.workspace')}</div>
        <div className="mb-1.5 px-0.5">
          <SpSwitcher spId={spId} />
        </div>
        <div className="mb-1 px-2.5 text-[11.5px] text-fg-faint">{sp?.activity_code ?? ''}</div>
        {SP_NAV.filter(visible).map((i) => <NavLink key={i.key} item={i} spId={spId} {...(onNavigate ? { onNavigate } : {})} />)}
      </div>
    </nav>
  );
}

function UserRow() {
  const t = useT();
  const me = useMe();
  const name = me?.user.name ?? '';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  return (
    <div className="flex items-center gap-2.5 border-t border-line px-3 py-3">
      <Link to="/account" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md hover:bg-hover" aria-label={t('nav.account')}>
        <div className="flex size-8 flex-none items-center justify-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{initials}</div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium">{name}</div>
          <div className="truncate text-[11.5px] text-fg-faint">{me?.active ? t(`role.${me.active.role}` as MessageKey) : ''}</div>
        </div>
      </Link>
      <NotificationBell />
      <Prefs />
    </div>
  );
}

export function Shell() {
  const t = useT();
  const mobile = useIsMobile();
  const sp = useCurrentSp();
  const [drawer, setDrawer] = useState(false);
  const segment = useActiveSegment();

  if (!mobile) {
    return (
      <div className="flex h-dvh bg-bg text-fg">
        <aside className="dark flex w-[248px] flex-none flex-col border-r border-line bg-sidebar text-fg">
          <div className="px-4 pb-3 pt-4"><Brand /></div>
          <NavBody sp={sp} />
          <UserRow />
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          <OverLimitBanner sp={sp} />
          <Outlet />
        </main>
      </div>
    );
  }

  const allItems = [...FIRM_NAV, ...SP_NAV];
  // The firm overview is not for an entrepreneur's own sign-in: their first tab is their dashboard.
  const tabKeys = useMe()?.active?.role === 'SP_USER' ? (['dashboard', ...TAB_KEYS.slice(1)] as const) : TAB_KEYS;
  const tabs = tabKeys.map((k) => allItems.find((i) => i.key === k)!);
  const current = allItems.find((i) => i.segment === segment);
  return (
    <div className="flex h-dvh flex-col bg-bg text-fg">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-line bg-surface px-2">
        <Button variant="ghost" size="icon" onClick={() => setDrawer(true)} aria-label={t('nav.menu')}><Menu /></Button>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-semibold">{current ? t(current.label) : t('app.name')}</div>
          {current?.to === 'sp' ? <div className="truncate text-[11.5px] text-fg-faint">{sp?.name}</div> : <div className="truncate text-[11.5px] text-fg-faint">{t('app.firm')}</div>}
        </div>
        <NotificationBell />
        <Prefs />
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        <OverLimitBanner sp={sp} />
        <Outlet />
      </main>
      <nav className="flex flex-none border-t border-line bg-surface pb-[var(--safe-bottom)]" aria-label={t('nav.menu')}>
        {tabs.map((i) => {
          const Icon = i.icon;
          const active = segment === i.segment;
          const cls = cn('flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium text-fg-faint', active && 'text-accent');
          const inner = (<><Icon className="size-5" /><span>{t(i.short ?? i.label)}</span></>);
          return i.to === 'firm' ? (
            <Link key={i.key} to="/overview" className={cls}>{inner}</Link>
          ) : (
            <Link key={i.key} to="/sp/$spId/$section" params={{ spId: sp?.id ?? '', section: i.segment }} className={cls}>{inner}</Link>
          );
        })}
        <button type="button" className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium text-fg-faint" onClick={() => setDrawer(true)}>
          <MoreHorizontal className="size-5" />
          <span>{t('nav.more')}</span>
        </button>
      </nav>
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent forceSide="left" title={<Brand />} width="sm" className="bg-sidebar">
          <div className="flex h-full flex-col">
            <NavBody sp={sp} onNavigate={() => setDrawer(false)} />
            <UserRow />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
