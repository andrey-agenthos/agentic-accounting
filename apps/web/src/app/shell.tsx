import type { Me, Role } from '@sp/contracts';
import { formatDate } from '@sp/domain';
import { LOCALES, type MessageKey } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Banner, Button, Combobox, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Sheet, SheetContent, cn, useIsMobile } from '@sp/ui';
import { Link, Outlet, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { ArrowLeft, ChevronsUpDown, LogOut, Menu, Moon, MoreHorizontal, Sun, UserRound } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { signOut } from '@/api/auth';
import { useState, type ReactNode } from 'react';
import { fetchFirmSettings, fetchFirmTransactionsSummary, listSwitcherSps, type SwitcherSp } from '@/api';
import { useQuery } from '@tanstack/react-query';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { useAttentionBadge } from '@/features/attention/attention-page';
import { useActionSummary, useWaitingCounts } from '@/features/attention/use-action-items';
import { useCan } from '@/features/statements/use-role';
import { SpTaskHost } from '@/features/sp-panel/sp-task-host';
import { FIRM_NAV, SP_NAV, TAB_KEYS, flatNav, navTab, rowSegments, type NavItem, type NavTab } from './nav';
import { TabulaLogo } from './logo';
import { useTheme } from './theme';

const LAST_SP = 'sp.lastSp';
const lastSp = (): string | null => {
  try {
    return window.localStorage.getItem(LAST_SP);
  } catch {
    return null;
  }
};

const RECENT_SPS = 'sp.recent';
const RECENT_MAX = 3;
const recentSpIds = (): string[] => {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(RECENT_SPS) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const rememberSp = (id: string) => {
  try {
    window.localStorage.setItem(RECENT_SPS, JSON.stringify([id, ...recentSpIds().filter((x) => x !== id)].slice(0, RECENT_MAX + 1)));
  } catch {
    /* ignore */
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
      rememberSp(params.spId);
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

const rowCls = 'group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg';
const activeCls = 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent';
/** Inside an entrepreneur the header block carries the accent, so the selected page is neutral. */
const activeNeutralCls = 'bg-line text-fg hover:bg-line hover:text-fg';

function SegmentLink({ to, segment, spId, className, onNavigate, children }: { to: 'firm' | 'sp'; segment: string; spId: string; className: string; onNavigate?: (() => void) | undefined; children: ReactNode }) {
  if (to === 'firm') {
    return <Link to={`/${segment}` as '/overview'} className={className} onClick={onNavigate}>{children}</Link>;
  }
  return <Link to="/sp/$spId/$section" params={{ spId, section: segment }} className={className} onClick={onNavigate}>{children}</Link>;
}

/** Everything waiting for a person (business 6.3): units of work over all groups the member can resolve, shared with the "Čeka vas" page through the query cache. */
function AttentionBadge() {
  const { count, urgent } = useAttentionBadge();
  if (count === 0) return null;
  return <span className={`ml-auto min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 text-white ${urgent ? 'bg-st-danger' : 'bg-st-warning'}`} aria-label={String(count)}>{count > 99 ? '99+' : count}</span>;
}

/** The rows of a page where the move is not the member's (business R-30.2, R-30.5): a plain muted number, nothing at zero. */
function WaitingCount({ navKey }: { navKey: string }) {
  const count = useWaitingCounts()[navKey] ?? 0;
  if (count === 0) return null;
  return <span className="ml-auto min-w-5 px-1.5 text-center text-[11.5px] font-medium leading-5 text-fg-faint" aria-label={String(count)}>{count}</span>;
}

/** A dot on "Postavke biroa" for owners while firm-account items (email import, ...) are open; they are listed on the settings page. */
function AccountDot() {
  const t = useT();
  const owner = useMe()?.active?.role === 'OWNER';
  const { data } = useActionSummary();
  if (!owner || !data?.groups.some((g) => g.group === 'account' && g.count > 0)) return null;
  return <span role="img" className="ml-auto size-2 rounded-full bg-st-warning" aria-label={t('nav.account_items')} />;
}

/** The count on the phone's "Čeka vas" tab, same figure as the menu badge. */
function TabBadge() {
  const { count, urgent } = useAttentionBadge();
  if (count === 0) return null;
  return <span className={`absolute right-[calc(50%-22px)] top-1.5 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4 text-white ${urgent ? 'bg-st-danger' : 'bg-st-warning'}`} aria-label={String(count)}>{count > 99 ? '99+' : count}</span>;
}

/** One top-level row and, while the user is inside it, its children (indented, no icons). */
function NavRow({ item, spId, visible, onNavigate, tone = 'accent' }: { item: NavItem; spId: string; tone?: 'accent' | 'neutral'; visible: (i: { key?: string; roles?: readonly Role[] | undefined }) => boolean; onNavigate?: (() => void) | undefined }) {
  const t = useT();
  const segment = useActiveSegment();
  const children = (item.children ?? []).filter(visible);
  const target = item.segment ?? children[0]?.segment;
  if (!target) return null;
  const inside = !!segment && rowSegments(item).includes(segment);
  // A pure group is always open; a row that is a page itself shows its children only while the user is inside it.
  const open = !item.segment || inside;
  const self = (!!item.segment && segment === item.segment) || (!!segment && (item.also ?? []).includes(segment));
  const Icon = item.icon;
  const activeStyle = tone === 'neutral' ? activeNeutralCls : activeCls;
  return (
    <>
      <SegmentLink to={item.to} segment={target} spId={spId} onNavigate={onNavigate} className={cn(rowCls, self && activeStyle, inside && !self && 'text-fg')}>
        <Icon className="size-[17px] shrink-0" />
        <span className="truncate">{t(item.label)}</span>
        {item.key === 'firm-settings' ? <AccountDot /> : null}
      </SegmentLink>
      {open && children.length > 0 ? (
        <div className="ml-[18px] flex flex-col gap-0.5 border-l border-line pl-2">
          {children.map((c) => (
            <SegmentLink key={c.key} to={c.to} segment={c.segment} spId={spId} onNavigate={onNavigate} className={cn(rowCls, 'h-8 text-[13px]', segment === c.segment && activeStyle)}>
              <span className="truncate">{t(c.label)}</span>
              {c.key === 'attention' ? <AttentionBadge /> : <WaitingCount navKey={c.key} />}
            </SegmentLink>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** Picks an entrepreneur and opens it on the page the user is on (the dashboard when that page is a firm page). */
function SpSwitcher({ spId, placeholder }: { spId: string; placeholder: string }) {
  const t = useT();
  const navigate = useNavigate();
  const segment = useActiveSegment();
  const { data: sps = [] } = useSwitcherSps();
  const options = sps.map((s) => ({ value: s.id, label: s.name, hint: s.owner_name }));
  return (
    <Combobox
      options={options}
      value={spId}
      onChange={(id) => void navigate({ to: '/sp/$spId/$section', params: { spId: id, section: segment && SP_NAV.some((n) => rowSegments(n).includes(segment)) ? segment : 'dashboard' } })}
      placeholder={placeholder}
      searchPlaceholder={t('shell.search_sp')}
      emptyText={t('shell.no_sp')}
    />
  );
}

/** The mark alone; who is signed in and for which firm sits at the foot of the menu. */
function Brand() {
  const t = useT();
  return (
    <div className="flex items-center px-1.5">
      <TabulaLogo className="h-7 w-auto text-fg" label={t('app.name')} />
    </div>
  );
}

const headingCls = 'px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-fg-faint';

/** The firm context: the firm's pages, a way into one entrepreneur, and the last ones opened. */
function FirmMenu({ spId, visible, onNavigate }: { spId: string; visible: (i: { key?: string; roles?: readonly Role[] | undefined }) => boolean; onNavigate?: (() => void) | undefined }) {
  const t = useT();
  const { data: sps = [] } = useSwitcherSps();
  const recent = recentSpIds().map((id) => sps.find((s) => s.id === id)).filter((s): s is SwitcherSp => !!s).slice(0, RECENT_MAX);
  return (
    <>
      <div className="px-0.5 pb-2">
        <SpSwitcher spId="" placeholder={t('shell.jump_to_sp')} />
      </div>
      <div className="flex flex-col gap-0.5">
        {FIRM_NAV.filter(visible).map((i) => <NavRow key={i.key} item={i} spId={spId} visible={visible} onNavigate={onNavigate} />)}
      </div>
      {recent.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          <div className={headingCls}>{t('nav.recent')}</div>
          {recent.map((s) => (
            <Link key={s.id} to="/sp/$spId/$section" params={{ spId: s.id, section: 'dashboard' }} onClick={onNavigate} className={rowCls}>
              <span className="flex size-[17px] shrink-0 items-center justify-center rounded bg-line text-[9px] font-semibold text-fg-muted">{s.name.slice(0, 2).toUpperCase()}</span>
              <span className="truncate">{s.name}</span>
            </Link>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** The entrepreneur context: an accented header (way back, switcher) and the entrepreneur's pages in groups. */
function SpMenu({ sp, role, visible, onNavigate }: { sp: SwitcherSp | undefined; role: Role | undefined; visible: (i: { key?: string; roles?: readonly Role[] | undefined }) => boolean; onNavigate?: (() => void) | undefined }) {
  const t = useT();
  const me = useMe();
  const spId = sp?.id ?? '';
  const items = SP_NAV.filter((i) => visible(i) && (!i.needs || (i.needs === 'pdv' ? sp?.pdv_status === 'IN_PDV' : !!sp?.books.includes(i.needs))));
  return (
    <>
      <div className="rounded-lg border border-accent-line bg-accent-soft p-1.5">
        {role === 'SP_USER' ? null : (
          <Link to="/overview" onClick={onNavigate} className="flex h-7 items-center gap-2 rounded-md px-1.5 text-[12px] font-medium text-accent hover:bg-accent-line/40">
            <ArrowLeft className="size-3.5 shrink-0" />
            <span className="truncate">{t('nav.back_to_firm', { firm: me?.active?.firm_name ?? '' })}</span>
          </Link>
        )}
        <div className="mt-1"><SpSwitcher spId={spId} placeholder={t('shell.switch_sp')} /></div>
        {sp?.activity_code ? <div className="px-1.5 pt-1 text-[11.5px] text-fg-faint">{sp.activity_code}</div> : null}
      </div>
      <div className="flex flex-col gap-0.5">
        {items.map((i, idx) => (
          <div key={i.key} className="flex flex-col gap-0.5">
            {i.group && items[idx - 1]?.group !== i.group ? <div className={headingCls}>{t(`nav.group_${i.group}` as MessageKey)}</div> : null}
            {i.key === 'settings' ? <div className="mx-2.5 my-1.5 border-t border-line" /> : null}
            <NavRow item={i} spId={spId} tone="neutral" visible={visible} onNavigate={onNavigate} />
          </div>
        ))}
      </div>
    </>
  );
}

/** One context at a time: an entrepreneur's own sign-in and every `/sp/...` route show that entrepreneur's menu, everything else the firm's. */
function NavBody({ sp, onNavigate }: { sp: SwitcherSp | undefined; onNavigate?: () => void }) {
  const t = useT();
  const role = useMe()?.active?.role;
  const inSp = useRouterState({ select: (s) => s.location.pathname.startsWith('/sp/') }) || role === 'SP_USER';
  // Naplata: owners always; an accountant only while the firm setting allows it (business 29.3).
  const feesForAccountants = useQuery({ queryKey: ['firm', 'settings'], queryFn: fetchFirmSettings, enabled: role === 'ACCOUNTANT', staleTime: 60_000 }).data?.fees_accountants_see_collection;
  const visible = (i: { key?: string; roles?: readonly Role[] | undefined }) =>
    (!i.roles || (!!role && i.roles.includes(role))) && (i.key !== 'fees' || role === 'OWNER' || !!feesForAccountants);
  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-2" aria-label={t('nav.menu')}>
      {inSp ? <SpMenu sp={sp} role={role} visible={visible} onNavigate={onNavigate} /> : <FirmMenu spId={sp?.id ?? ''} visible={visible} onNavigate={onNavigate} />}
    </nav>
  );
}

/** The user row at the foot of the menu; account, language, theme and sign-out open from it as a menu. */
function UserRow() {
  const t = useT();
  const me = useMe();
  const navigate = useNavigate();
  const { locale, setLocale } = useI18n();
  const { theme, toggle } = useTheme();
  const qc = useQueryClient();
  const name = me?.user.name ?? '';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  const value = 'ml-auto pl-4 text-[12px] font-medium text-fg-faint';
  return (
    <div className="flex items-center gap-1.5 border-t border-line px-3 py-3">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 -m-1 text-left hover:bg-hover data-[state=open]:bg-hover" aria-label={t('nav.account')}>
            <div className="flex size-8 flex-none items-center justify-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{initials}</div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-medium">{name}</div>
              <div className="truncate text-[11.5px] text-fg-faint">{me?.active?.firm_name ?? ''}</div>
            </div>
            <ChevronsUpDown className="size-4 flex-none text-fg-faint" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-56">
          <DropdownMenuItem onSelect={() => void navigate({ to: '/account' })}><UserRound />{t('nav.account')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('shell.language')}</DropdownMenuLabel>
          {LOCALES.map((l) => (
            <DropdownMenuCheckboxItem key={l} checked={locale === l} onSelect={() => setLocale(l)}>
              {t(`shell.language_${l}` as MessageKey)}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); toggle(); }}>
            {theme === 'dark' ? <Moon /> : <Sun />}{t('shell.theme')}<span className={value}>{t(theme === 'dark' ? 'shell.theme_dark' : 'shell.theme_light')}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void signOut().then(() => { qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' }); qc.setQueryData(['me'], null); })}>
            <LogOut />{t('shell.sign_out')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NotificationBell />
    </div>
  );
}

/** The in-place entrepreneur panel and tasks exist on firm routes only; an SP workspace has its own screens (tech 11.15). */
function FirmLayers() {
  const firm = useRouterState({ select: (s) => !s.location.pathname.startsWith('/sp/') });
  return firm ? <SpTaskHost /> : null;
}

export function Shell() {
  const t = useT();
  const mobile = useIsMobile();
  const sp = useCurrentSp();
  const [drawer, setDrawer] = useState(false);
  const segment = useActiveSegment();
  const me = useMe();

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
        <FirmLayers />
      </div>
    );
  }

  const allItems = [...FIRM_NAV, ...SP_NAV];
  const pages = flatNav(allItems);
  // The firm overview is not for an entrepreneur's own sign-in: their first tab is their dashboard.
  const tabKeys = me?.active?.role === 'SP_USER' ? (['dashboard', ...TAB_KEYS.slice(1)] as const) : TAB_KEYS;
  const tabs = tabKeys.map((k) => navTab(k, allItems)).filter((i): i is NavTab => !!i);
  const current = pages.find((i) => i.segment === segment) ?? allItems.find((i) => !!segment && (i.also ?? []).includes(segment));
  return (
    <div className="flex h-dvh flex-col bg-bg text-fg">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-line bg-surface px-2">
        <Button variant="ghost" size="icon" onClick={() => setDrawer(true)} aria-label={t('nav.menu')}><Menu /></Button>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-semibold">{current ? t(current.label) : t('app.name')}</div>
          {current?.to === 'sp' ? <div className="truncate text-[11.5px] text-fg-faint">{sp?.name}</div> : <div className="truncate text-[11.5px] text-fg-faint">{me?.active?.firm_name}</div>}
        </div>
        <NotificationBell />
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        <OverLimitBanner sp={sp} />
        <Outlet />
      </main>
      <FirmLayers />
      <nav className="flex flex-none border-t border-line bg-surface pb-[var(--safe-bottom)]" aria-label={t('nav.menu')}>
        {tabs.map((i) => {
          const Icon = i.icon;
          const active = !!segment && i.segments.includes(segment);
          const cls = cn('flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium text-fg-faint', active && 'text-accent');
          const inner = (<><Icon className="size-5" /><span>{t(i.label)}</span></>);
          return i.to === 'firm' ? (
            <Link key={i.key} to={`/${i.segment}` as '/overview'} className={cn(cls, 'relative')}>{inner}{i.key === 'attention' ? <TabBadge /> : null}</Link>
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
        <SheetContent forceSide="left" title={<Brand />} width="sm" className="w-[360px] bg-sidebar">
          <div className="flex h-full flex-col">
            <NavBody sp={sp} onNavigate={() => setDrawer(false)} />
            <UserRow />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
