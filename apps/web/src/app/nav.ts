import type { Role } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import {
  BarChart3, BookOpen, Calculator, Briefcase, Coins, FileScan, FileSpreadsheet, CalendarCheck, FileText, Files, Landmark, ListChecks, Scale, LayoutDashboard, Receipt, Send, Settings, Wallet, Users, UsersRound, type LucideIcon,
} from 'lucide-react';

export type NavItem = { key: string; label: MessageKey; short?: MessageKey; icon: LucideIcon; to: 'firm' | 'sp'; segment: string; ready: boolean; /** Roles that see the item; all firm roles when omitted. */ roles?: readonly Role[] };

export const FIRM_NAV: NavItem[] = [
  { key: 'overview', label: 'nav.overview', short: 'nav.overview_short', icon: CalendarCheck, to: 'firm', segment: 'overview', ready: true },
  { key: 'email-run', label: 'nav.email_run', icon: Send, to: 'firm', segment: 'email-run', ready: true, roles: ['OWNER', 'ACCOUNTANT'] },
  { key: 'entrepreneurs', label: 'nav.entrepreneurs', icon: Briefcase, to: 'firm', segment: 'entrepreneurs', ready: true },
  { key: 'team', label: 'nav.team', icon: UsersRound, to: 'firm', segment: 'team', ready: true, roles: ['OWNER'] },
  { key: 'firm-calculators', label: 'nav.calculators', icon: Calculator, to: 'firm', segment: 'calculators', ready: true },
  { key: 'firm-settings', label: 'nav.firm_settings', icon: Settings, to: 'firm', segment: 'settings', ready: true },
  { key: 'credits', label: 'nav.credits', icon: Coins, to: 'firm', segment: 'credits', ready: true, roles: ['OWNER', 'ACCOUNTANT'] },
];

export const SP_NAV: NavItem[] = [
  { key: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard, to: 'sp', segment: 'dashboard', ready: true },
  { key: 'invoices', label: 'nav.invoices', icon: FileText, to: 'sp', segment: 'invoices', ready: true },
  { key: 'statements', label: 'nav.statements', icon: Landmark, to: 'sp', segment: 'statements', ready: true },
  { key: 'review', label: 'nav.review', icon: ListChecks, to: 'sp', segment: 'review', ready: true },
  { key: 'statement-files', label: 'nav.statement_files', icon: Files, to: 'sp', segment: 'statement-files', ready: true },
  { key: 'rules', label: 'nav.rules', icon: Scale, to: 'sp', segment: 'rules', ready: true, roles: ['OWNER', 'ACCOUNTANT'] },
  { key: 'income-book', label: 'nav.income_book', icon: BookOpen, to: 'sp', segment: 'income-book', ready: true },
  { key: 'expenses', label: 'nav.expenses', icon: Wallet, to: 'sp', segment: 'expenses', ready: true },
  { key: 'taxes', label: 'nav.taxes', icon: Receipt, to: 'sp', segment: 'taxes', ready: true },
  { key: 'forms', label: 'nav.forms', icon: FileSpreadsheet, to: 'sp', segment: 'forms', ready: true },
  { key: 'documents', label: 'nav.documents', icon: FileScan, to: 'sp', segment: 'documents', ready: true },
  { key: 'customers', label: 'nav.customers', icon: Users, to: 'sp', segment: 'customers', ready: true },
  { key: 'obligations', label: 'nav.obligations', icon: Receipt, to: 'sp', segment: 'obligations', ready: false },
  { key: 'reports', label: 'nav.reports', icon: BarChart3, to: 'sp', segment: 'reports', ready: false },
  { key: 'settings', label: 'nav.settings', icon: Settings, to: 'sp', segment: 'settings', ready: true },
  { key: 'calculators', label: 'nav.calculators', icon: Calculator, to: 'sp', segment: 'calculators', ready: true },
];

/** Bottom tab bar on phones: the four daily screens; the rest lives behind "More". */
export const TAB_KEYS = ['overview', 'invoices', 'statements', 'customers'] as const;
