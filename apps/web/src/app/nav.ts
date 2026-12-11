import type { Role } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import {
  BookOpen, Calculator, NotebookText, Percent, Warehouse, Briefcase, CalendarCheck, FileText, HandCoins, Inbox, Landmark, ListChecks, Mail, Scale, LayoutDashboard, Receipt, Settings, Wallet, Users, type LucideIcon,
} from 'lucide-react';

type NavBase = {
  key: string;
  label: MessageKey;
  short?: MessageKey;
  to: 'firm' | 'sp';
  /** Heading the row sits under in the entrepreneur menu; rows without one are listed first or last. */
  group?: 'documents' | 'books' | 'taxes';
  /** Shown only for an SP in the PDV system (business 26.1); the SP's books gate the book rows the same way. */
  needs?: 'pdv' | 'KR' | 'KPO' | 'KSS';
  /** Roles that see the item; all firm roles when omitted. */
  roles?: readonly Role[];
};

/** A child row of a group: no icon, always a page of its own. */
export type NavChild = NavBase & { segment: string; icon?: undefined };

/**
 * A top-level row. Without `segment` it is a pure group that opens its first visible child.
 * `also` lists screens that belong to the row without a row of their own (the send run is a step of the overview).
 */
export type NavItem = NavBase & { icon: LucideIcon; segment?: string; also?: readonly string[]; children?: readonly NavChild[] };

export const FIRM_NAV: NavItem[] = [
  { key: 'overview', label: 'nav.overview', short: 'nav.overview_short', icon: CalendarCheck, to: 'firm', segment: 'overview', also: ['monthly-obligations'] },
  // Everything that needs a person, grouped in tabs; the row carries the count of open items.
  { key: 'attention', label: 'nav.attention', short: 'nav.attention', icon: Inbox, to: 'firm', segment: 'attention' },
  // Everything that reached the firm address, whatever it carries (statements today, invoices and bills next); the held
  // mail that needs a decision is also a group of "Čeka vas" (business 25.9).
  { key: 'email-inbox', label: 'nav.email_inbox', short: 'nav.email_inbox_short', icon: Mail, to: 'firm', segment: 'email-inbox' },
  // Every SP's bank lines in one list, open ones first: what keeps a month from being sent (business 12.5.5).
  // Its own URL segment: `statements` is the SP's row, and the shell lights rows by the last segment.
  { key: 'firm-statements', label: 'nav.firm_statements', short: 'nav.firm_statements_short', icon: Landmark, to: 'firm', segment: 'all-statements' },
  { key: 'entrepreneurs', label: 'nav.entrepreneurs', icon: Briefcase, to: 'firm', segment: 'entrepreneurs' },
  { key: 'firm-calculators', label: 'nav.calculators', icon: Calculator, to: 'firm', segment: 'calculators' },
  // One row: the firm settings (firm, bank accounts, subscription, team, credits, advanced) have their own menu at /settings.
  { key: 'firm-settings', label: 'nav.firm_settings', icon: Settings, to: 'firm', segment: 'settings' },
];

export const SP_NAV: NavItem[] = [
  { key: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard, to: 'sp', segment: 'dashboard' },
  { key: 'review', label: 'nav.review', icon: ListChecks, to: 'sp', segment: 'review' },
  { key: 'invoices', label: 'nav.invoices', icon: FileText, to: 'sp', segment: 'invoices', group: 'documents' },
  {
    key: 'statements', label: 'nav.statements', icon: Landmark, to: 'sp', segment: 'statements', group: 'documents',
    children: [{ key: 'statement-files', label: 'nav.statement_files', to: 'sp', segment: 'statement-files' }],
  },
  { key: 'customers', label: 'nav.customers', icon: Users, to: 'sp', segment: 'customers', group: 'documents' },
  { key: 'income-book', label: 'nav.income_book', icon: BookOpen, to: 'sp', segment: 'income-book', group: 'books' },
  { key: 'expenses', label: 'nav.expenses', icon: Wallet, to: 'sp', segment: 'expenses', group: 'books' },
  { key: 'expense-book', label: 'nav.expense_book', icon: NotebookText, to: 'sp', segment: 'expense-book', group: 'books', needs: 'KR' },
  { key: 'receivables-book', label: 'nav.receivables_book', icon: Scale, to: 'sp', segment: 'receivables-book', group: 'books', needs: 'KPO' },
  { key: 'assets-book', label: 'nav.assets_book', icon: Warehouse, to: 'sp', segment: 'assets-book', group: 'books', needs: 'KSS' },
  { key: 'rules', label: 'nav.rules', icon: Scale, to: 'sp', segment: 'rules', roles: ['OWNER', 'ACCOUNTANT'], group: 'books' },
  { key: 'pdv', label: 'nav.pdv', icon: Percent, to: 'sp', segment: 'pdv', group: 'taxes', needs: 'pdv' },
  { key: 'contributions', label: 'nav.contributions', icon: HandCoins, to: 'sp', segment: 'contributions', group: 'taxes' },
  { key: 'income-tax', label: 'nav.income_tax', icon: Receipt, to: 'sp', segment: 'income-tax', group: 'taxes' },
  { key: 'calculators', label: 'nav.calculators', icon: Calculator, to: 'sp', segment: 'calculators', group: 'taxes' },
  { key: 'settings', label: 'nav.sp_settings', icon: Settings, to: 'sp', segment: 'settings' },
];

/** Every row that is a page, children included, in menu order. */
export const flatNav = (items: readonly NavItem[]): (NavItem | NavChild)[] =>
  items.flatMap((i) => [...(i.segment ? [i] : []), ...(i.children ?? [])]);

/** The segments that light up a row: its own, its `also` screens and its children's. */
export const rowSegments = (i: NavItem): string[] => [...(i.segment ? [i.segment] : []), ...(i.also ?? []), ...(i.children ?? []).map((c) => c.segment)];

/** Bottom tab bar on phones: the four daily screens; the rest lives behind "More". */
export const TAB_KEYS = ['overview', 'invoices', 'statements', 'customers'] as const;
