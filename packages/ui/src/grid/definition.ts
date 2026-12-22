import type { AggregateFn, FilterChip, MatchMode, SortKey } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StatusTone } from '../primitives/status';

export type GridRow = { id: string } & Readonly<Record<string, unknown>>;

export type ColumnType = 'text' | 'money' | 'number' | 'percent' | 'date' | 'status' | 'code' | 'custom';

export type StatusMap = Readonly<Record<string, { label: MessageKey; tone: StatusTone }>>;

export type CellContext = { currency: string };

/** What a screen declares per column; the framework supplies resize, order, pin, hide, sort, copy, a11y (tech spec 07 §7.4). */
export type GridColumn<Row extends GridRow = GridRow> = {
  key: string;
  header: MessageKey;
  /** Header group (11.4.1): adjacent columns with the same group get one label above their titles, as in an official book form. */
  group?: MessageKey;
  type: ColumnType;
  width: { default: number; min: number; max?: number };
  sortable?: boolean;
  align?: 'end' | 'center';
  /** Shown until the user chooses columns. Default true. */
  hidden?: boolean;
  pinned?: 'left' | 'right';
  /** Footer aggregate over ALL rows matching the filter, computed by the server. */
  aggregate?: AggregateFn;
  /** Column that carries the currency of a money cell. Default `currency`. */
  currencyKey?: string;
  /** Tone of a money cell. */
  moneyTone?: 'in' | 'out' | 'auto';
  statuses?: StatusMap;
  /** Status column editable from the list (business 17.1.3). */
  editableStatus?: boolean;
  render?: (row: Row) => ReactNode;
  /** Text used for copy-as-TSV when `render` is custom. */
  text?: (row: Row) => string;
};

export type FilterEditorKind = 'multi_select' | 'text' | 'date_range' | 'number_range' | 'boolean' | 'entity';

export type FilterFieldDef = {
  key: string;
  label: MessageKey;
  editor: FilterEditorKind;
  /** Static options; labels are message keys. Entity editors take options from the screen at runtime. */
  options?: readonly { value: string; label: MessageKey }[];
  group?: MessageKey;
};

export type BuiltinView = {
  id: string;
  label: MessageKey;
  chips: readonly FilterChip[];
  match?: MatchMode;
  sort?: readonly SortKey[];
};

/** Mobile card layout of the same list (tech spec 07 §7.9: below 768 px a list is a card list). */
export type CardLayout<Row extends GridRow = GridRow> = {
  /** Column key shown as the card title. */
  title: string;
  subtitle?: string;
  /** Big figure at the top right. */
  amount?: string;
  /** Status pill. */
  badge?: string;
  /** Small label/value pairs along the bottom. */
  meta?: readonly string[];
  /** Custom title/subtitle rendering. */
  renderTitle?: (row: Row) => ReactNode;
  /** A row's own button(s) at the bottom of the card (the list's one-click action); tapping it does not open the card. */
  action?: (row: Row) => ReactNode;
};

export type BulkUndo = () => Promise<void>;
/** What a bulk action did: `note` is its own result in words (one line of the toast), `undo` reverts it. */
export type BulkOutcome = { note?: string; undo?: BulkUndo };

export type BulkActionDef = {
  key: string;
  label: MessageKey;
  destructive?: boolean;
  /** Icon before the label, so neighbouring actions can be told apart at a glance. */
  icon?: LucideIcon;
  /** A risky action asks first (tech 11.5). Both messages get `{count}`: the rows the action applies to. */
  confirm?: { title: MessageKey; body: MessageKey };
  /** How many of the selected rows the action applies to (default: all of them). At 0 the button is disabled. */
  appliesTo?: (ids: readonly string[]) => number;
  /** Heading of the action's group in the menu (`bulkDisplay: 'menu'`); neighbours with the same one share it. */
  section?: MessageKey;
  /** Menu only: actions with the same value are variants of one thing, so ticking one unticks the others. */
  exclusive?: string;
  /** Menu only: when it fails, the ticked actions after it are not run (they would use wrong figures). */
  requiredForNext?: boolean;
  /** May return how to revert what it did (the toast then offers "Poništi" for a while), alone or with a note. Throws when it failed. */
  run: (ids: readonly string[]) => Promise<BulkOutcome | BulkUndo | void> | BulkOutcome | BulkUndo | void;
};

export type ListDefinition<Row extends GridRow = GridRow> = {
  tableKey: string;
  title: MessageKey;
  /** Module icon shown before the title. */
  icon?: LucideIcon;
  /** ICU plural message with `{count}`. */
  countLabel: MessageKey;
  columns: readonly GridColumn<Row>[];
  filterFields: readonly FilterFieldDef[];
  searchPlaceholder: MessageKey;
  defaultSort: readonly SortKey[];
  /**
   * A status tab strip = fixed filters on one multi-select field.
   * `display: 'select'` renders it as a dropdown (with the same coloured dots) when there are too many statuses for a strip.
   * `allLabel` replaces the generic "All" for the unfiltered option.
   */
  statusTabs?: {
    field: string;
    /**
     * `values` lets one tab cover several values of the field (default: just `value`): a phase of a lifecycle rather
     * than one status per tab. `tone` colours a grouped tab's dot (default: the tone of the status `value`).
     */
    options: readonly { value: string; label: MessageKey; values?: readonly string[]; tone?: StatusTone }[];
    display?: 'tabs' | 'select';
    allLabel?: MessageKey;
  };
  builtinViews?: readonly BuiltinView[];
  card: CardLayout<Row>;
  bulkActions?: readonly BulkActionDef[];
  /**
   * `menu` puts the bulk actions in one "Radnje" dropdown of checkboxes that run together, in the order listed here
   * (tech 11.5). For lists with more than four of them; the default is one button per action.
   */
  bulkDisplay?: 'buttons' | 'menu';
  emptyTitle: MessageKey;
  emptyBody: MessageKey;
};

/** URL-driven list state (tech spec 08 §8.5). */
export type ListState = {
  q: string;
  sort: readonly SortKey[];
  chips: readonly FilterChip[];
  match: MatchMode;
  tab: string | undefined;
};

export type Density = 'compact' | 'comfortable' | 'spacious';
