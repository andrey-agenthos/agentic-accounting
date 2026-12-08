import type { Role } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import {
  BookOpen, Calculator, Briefcase, CalendarCheck, FileText, HandCoins, Landmark, ListChecks, Scale, LayoutDashboard, Receipt, Settings, Wallet, Users, type LucideIcon,
} from 'lucide-react';

type NavBase = {
  key: string;
  label: MessageKey;
  short?: MessageKey;
  to: 'firm' | 'sp';
  /** Roles that see the item; all firm roles when omitted. */
  roles?: readonly Role[];
};

/** A child row of a group: no icon, always a page of its own. */
export type NavChild = NavBase & { segment: string; icon?: undefined };

/**
 * A top-level row. Without `segment` it is a pure group (Settings) that opens its first visible child.
 * `also` lists screens that belong to the row without a row of their own (the send run is a step of the overview).
 */
export type NavItem = NavBase & { icon: LucideIcon; segment?: string; also?: readonly string[]; children?: readonly NavChild[] };

export const FIRM_NAV: NavItem[] = [
  { key: 'overview', label: 'nav.overview', short: 'nav.overview_short', icon: CalendarCheck, to: 'firm', segment: 'overview', also: ['email-run'] },
  { key: 'entrepreneurs', label: 'nav.entrepreneurs', icon: Briefcase, to: 'firm', segment: 'entrepreneurs' },
  { key: 'firm-calculators', label: 'nav.calculators', icon: Calculator, to: 'firm', segment: 'calculators' },
  {
    key: 'firm-settings-group', label: 'nav.settings', icon: Settings, to: 'firm',
    children: [
      { key: 'firm-settings', label: 'nav.firm', to: 'firm', segment: 'settings' },
      { key: 'team', label: 'nav.team', to: 'firm', segment: 'team', roles: ['OWNER'] },
      { key: 'credits', label: 'nav.credits', to: 'firm', segment: 'credits', roles: ['OWNER', 'ACCOUNTANT'] },
    ],
  },
];

export const SP_NAV: NavItem[] = [
  { key: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard, to: 'sp', segment: 'dashboard' },
  { key: 'invoices', label: 'nav.invoices', icon: FileText, to: 'sp', segment: 'invoices' },
  {
    key: 'statements', label: 'nav.statements', icon: Landmark, to: 'sp', segment: 'statements',
    children: [{ key: 'statement-files', label: 'nav.statement_files', to: 'sp', segment: 'statement-files' }],
  },
  { key: 'review', label: 'nav.review', icon: ListChecks, to: 'sp', segment: 'review' },
  { key: 'rules', label: 'nav.rules', icon: Scale, to: 'sp', segment: 'rules', roles: ['OWNER', 'ACCOUNTANT'] },
  { key: 'income-book', label: 'nav.income_book', icon: BookOpen, to: 'sp', segment: 'income-book' },
  { key: 'expenses', label: 'nav.expenses', icon: Wallet, to: 'sp', segment: 'expenses' },
  { key: 'contributions', label: 'nav.contributions', icon: HandCoins, to: 'sp', segment: 'contributions' },
  { key: 'income-tax', label: 'nav.income_tax', icon: Receipt, to: 'sp', segment: 'income-tax' },
  { key: 'customers', label: 'nav.customers', icon: Users, to: 'sp', segment: 'customers' },
  { key: 'settings', label: 'nav.settings', icon: Settings, to: 'sp', segment: 'settings' },
  { key: 'calculators', label: 'nav.calculators', icon: Calculator, to: 'sp', segment: 'calculators' },
];

/** Every row that is a page, children included, in menu order. */
export const flatNav = (items: readonly NavItem[]): (NavItem | NavChild)[] =>
  items.flatMap((i) => [...(i.segment ? [i] : []), ...(i.children ?? [])]);

/** The segments that light up a row: its own, its `also` screens and its children's. */
export const rowSegments = (i: NavItem): string[] => [...(i.segment ? [i.segment] : []), ...(i.also ?? []), ...(i.children ?? []).map((c) => c.segment)];

/** Bottom tab bar on phones: the four daily screens; the rest lives behind "More". */
export const TAB_KEYS = ['overview', 'invoices', 'statements', 'customers'] as const;
