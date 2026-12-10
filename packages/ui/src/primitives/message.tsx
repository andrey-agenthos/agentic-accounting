import { File, FileArchive, FileCode, FileImage, FileSpreadsheet, FileText, type LucideIcon } from 'lucide-react';
import { cn } from '../cn';
import { IconChip } from './icon-chip';
import type { StatusTone } from './status';

/** One block of an email body as it is sent: a paragraph of lines or a table of figures. */
export type MessageBlock =
  | { lines: string[] }
  | { table: { head: string[]; rows: string[][]; foot?: string[] | undefined; align: ('left' | 'right')[] } };

/**
 * An email body as the recipient sees it (the obligations email of business 8.3, invoice messages): paragraphs, and
 * tables with aligned columns and tabular figures. Renders the same blocks the HTML email is built from.
 */
export function MessageBody({ blocks, className }: { blocks: readonly MessageBlock[]; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-4 text-[13.5px] leading-relaxed text-fg', className)}>
      {blocks.map((b, i) => ('table' in b ? <MessageTable key={i} t={b.table} /> : (
        <p key={i} className="whitespace-pre-wrap break-words">{b.lines.join('\n')}</p>
      )))}
    </div>
  );
}

function MessageTable({ t }: { t: Extract<MessageBlock, { table: unknown }>['table'] }) {
  // The first column (a label) may wrap; dates, periods and amounts stay on one line so the columns read straight down.
  const align = (c: number) => cn(t.align[c] === 'right' ? 'text-right tabular-nums' : 'text-left', c > 0 && 'whitespace-nowrap');
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-[13px]">
        <thead className="bg-subtle">
          <tr>{t.head.map((h, c) => <th key={c} className={cn('px-3 py-2 text-[12px] font-medium text-fg-muted', align(c))}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i} className="border-t border-line">{r.map((v, c) => <td key={c} className={cn('px-3 py-2', align(c))}>{v}</td>)}</tr>
          ))}
        </tbody>
        {t.foot ? (
          <tfoot className="bg-subtle">
            <tr className="border-t border-line">{t.foot.map((v, c) => <td key={c} className={cn('px-3 py-2 font-semibold', align(c))}>{v}</td>)}</tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

/** Icon and tone per document type, from the content type or the file extension. */
function fileKind(name: string, contentType?: string): { icon: LucideIcon; tone: StatusTone; label: string } {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  const type = contentType ?? '';
  if (type === 'application/pdf' || ext === 'pdf') return { icon: FileText, tone: 'danger', label: 'PDF' };
  if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'].includes(ext)) return { icon: FileImage, tone: 'info', label: ext.toUpperCase() || 'IMG' };
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || type.includes('spreadsheet') || type === 'text/csv') return { icon: FileSpreadsheet, tone: 'success', label: ext.toUpperCase() };
  if (['xml', 'json'].includes(ext) || type.includes('xml') || type.includes('json')) return { icon: FileCode, tone: 'progress', label: ext.toUpperCase() };
  if (['zip', 'rar', '7z'].includes(ext) || type.includes('zip')) return { icon: FileArchive, tone: 'warning', label: ext.toUpperCase() };
  return { icon: File, tone: 'neutral', label: ext.toUpperCase() };
}

const sizeText = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export type AttachmentItem = { name: string; size: number; contentType?: string | undefined; onOpen?: (() => void) | undefined };

/** Files of a message: a document-type icon, the file name, type and size; a click opens the file when `onOpen` is set. */
export function AttachmentList({ items, className }: { items: readonly AttachmentItem[]; className?: string }) {
  return (
    <ul className={cn('flex flex-col gap-2', className)}>
      {items.map((a) => {
        const k = fileKind(a.name, a.contentType);
        const body = (
          <>
            <IconChip icon={k.icon} tone={k.tone} />
            <span className="min-w-0 flex-1 text-left leading-tight">
              <span className="block truncate text-[13px] font-medium text-fg">{a.name}</span>
              <span className="block text-[11.5px] text-fg-faint">{[k.label, sizeText(a.size)].filter(Boolean).join(' · ')}</span>
            </span>
          </>
        );
        return (
          <li key={a.name}>
            {a.onOpen ? (
              <button type="button" onClick={a.onOpen} className="flex w-full items-center gap-3 rounded-lg border border-line p-2 transition-colors hover:bg-hover">{body}</button>
            ) : (
              <div className="flex items-center gap-3 rounded-lg border border-line p-2">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
