import { formatDate, formatDecimal, formatPercent } from '@sp/domain';
import type { TFunction } from '@sp/messages';
import { Code, DateText, Money, NumberText, Percent } from '../primitives/figures';
import { StatusBadge, StatusSelect, type StatusOption } from '../primitives/status';
import type { GridColumn, GridRow } from './definition';

export function statusOptions<Row extends GridRow>(col: GridColumn<Row>, t: TFunction): StatusOption[] {
  return Object.entries(col.statuses ?? {}).map(([value, s]) => ({ value, label: t(s.label), tone: s.tone }));
}

function raw<Row extends GridRow>(col: GridColumn<Row>, row: Row): unknown {
  return col.key.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), row);
}

export function CellValue<Row extends GridRow>({
  col,
  row,
  t,
  onStatusChange,
}: {
  col: GridColumn<Row>;
  row: Row;
  t: TFunction;
  onStatusChange?: ((row: Row, columnKey: string, value: string) => void) | undefined;
}) {
  if (col.render) return <>{col.render(row)}</>;
  const value = raw(col, row);
  if (value === undefined || value === null || value === '') return <span className="text-fg-faint">—</span>;
  switch (col.type) {
    case 'money':
      return <Money amount={String(value)} currency={String(row[col.currencyKey ?? 'currency'] ?? 'BAM')} tone={col.moneyTone} />;
    case 'number':
      return <NumberText value={Number(value)} />;
    case 'percent':
      return <Percent value={Number(value)} />;
    case 'date':
      return <DateText value={String(value)} />;
    case 'code':
      return <Code className="block truncate">{String(value)}</Code>;
    case 'status': {
      const s = col.statuses?.[String(value)];
      if (!s) return <span>{String(value)}</span>;
      if (col.editableStatus && onStatusChange) {
        return <StatusSelect value={String(value)} options={statusOptions(col, t)} onChange={(v) => onStatusChange(row, col.key, v)} />;
      }
      return <StatusBadge tone={s.tone}>{t(s.label)}</StatusBadge>;
    }
    default:
      return <span className="truncate">{String(value)}</span>;
  }
}

/** Plain text of a cell exactly as displayed (for copy as TSV). */
export function cellText<Row extends GridRow>(col: GridColumn<Row>, row: Row, t: TFunction): string {
  if (col.text) return col.text(row);
  const value = raw(col, row);
  if (value === undefined || value === null) return '';
  switch (col.type) {
    case 'money':
      return formatDecimal(String(value), 2);
    case 'date':
      return formatDate(String(value));
    case 'percent':
      return formatPercent(Number(value));
    case 'status':
      return col.statuses?.[String(value)] ? t(col.statuses[String(value)]!.label) : String(value);
    default:
      return String(value);
  }
}
