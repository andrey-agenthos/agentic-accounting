import { addMoney, subMoney } from '@sp/domain';
import { BCP47, type MessageKey } from '@sp/messages';
import { useI18n, useT } from '@sp/messages/react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Money, Select, StatStrip, toast } from '@sp/ui';
import type { BookPdfKind, BookPdfScript } from '@sp/contracts';
import { useMutation } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { fetchBookPdf, saveFormFile } from '@/api';
import { errorText } from '@/shared/error-text';
import type { FilterAst, ListInput } from '@sp/contracts';
import { todayIso } from '@/shared/dates';

/** A book page shows one year (and in the form layout one month); both are part of the URL. */
export type BookSearch = { year?: number | undefined; month?: number | undefined };
export const thisYear = () => Number(todayIso().slice(0, 4));
const pad = (n: number) => String(n).padStart(2, '0');

/** Adds the year (and month) of the page to a list request. */
export function inPeriod(input: ListInput, year: number, month: number | undefined, dateField: string, extra: object[] = []): ListInput {
  const range = month ? [{ [dateField]: { between: [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`] } }] : [];
  return { ...input, filter: { and: [{ year: { eq: year } }, ...range, ...extra, ...(input.filter?.and ?? [])] } as FilterAst };
}

export function YearSelect({ year, onChange }: { year: number; onChange: (y: number) => void }) {
  const years = Array.from({ length: 6 }, (_, k) => thisYear() + 1 - k).map((y) => ({ value: String(y), label: String(y) }));
  return <Select size="sm" className="w-24" value={String(year)} onValueChange={(v) => onChange(Number(v))} options={years} />;
}

export function MonthSelect({ month, onChange }: { month: number | undefined; onChange: (m: number | undefined) => void }) {
  const { t, locale } = useI18n();
  const options = [
    { value: 'all', label: t('kpr2.all_year') },
    ...Array.from({ length: 12 }, (_, k) => ({ value: String(k + 1), label: new Date(2000, k, 1).toLocaleString(BCP47[locale], { month: 'long' }) })),
  ];
  return <Select size="sm" className="w-36" value={month ? String(month) : 'all'} onValueChange={(v) => onChange(v === 'all' ? undefined : Number(v))} options={options} />;
}

/**
 * "Doneseno stanje / Promet perioda / Ukupno za prenos" of an official book form (business 26.3, 26.6): the column
 * sums before the chosen month, in it, and through it. With no month, the whole year.
 */
export function CarryTable<K extends string>({ columns, months, month }: { columns: readonly { key: K; header: MessageKey }[]; months: readonly ({ month: number } & Record<K, string>)[]; month: number | undefined }) {
  const t = useT();
  const sum = (rows: typeof months) => Object.fromEntries(columns.map((c) => [c.key, rows.reduce((a, m) => addMoney(a, m[c.key]), '0.00')])) as Record<K, string>;
  const zero = sum([]);
  const brought = month ? sum(months.filter((m) => m.month < month)) : zero;
  const through = month ? sum(months.filter((m) => m.month <= month)) : sum(months);
  const period = Object.fromEntries(columns.map((c) => [c.key, subMoney(through[c.key], brought[c.key])])) as Record<K, string>;
  const rows = [
    { key: 'brought', label: t('kpr2.brought'), values: brought },
    { key: 'month', label: t('kpr2.this_period'), values: period },
    { key: 'carried', label: t('kpr2.carried'), values: through },
  ];
  return (
    <StatStrip
      footer={(
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-fg-muted">
                <th className="px-4 py-2 font-medium" />
                {columns.map((c) => <th key={c.key} className="px-3 py-2 text-right font-medium">{t(c.header)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.key === 'carried' ? 'font-semibold' : 'border-b border-line'}>
                  <th scope="row" className="whitespace-nowrap px-4 py-2 text-left font-medium">{r.label}</th>
                  {columns.map((c) => <td key={c.key} className="px-3 py-2 text-right font-figures"><Money amount={r.values[c.key]} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    />
  );
}

/** Downloads the book of the year as a PDF in the official layout (business 26.2-26.8). */
export function BookPdfButton({ spId, book, year }: { spId: string; book: BookPdfKind; year: number }) {
  const t = useT();
  const pdf = useMutation({
    mutationFn: (script: BookPdfScript) => fetchBookPdf(spId, book, year, script),
    onSuccess: (file) => saveFormFile(file),
    onError: (e) => toast.error(errorText(t, e)),
  });
  // Latin by default; Cyrillic on request (business 26.2, Q-BK-10).
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="secondary" size="sm" disabled={pdf.isPending}><FileDown />{t('books.pdf')}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => pdf.mutate('LATIN')}>{t('books.pdf_latin')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => pdf.mutate('CYRILLIC')}>{t('books.pdf_cyrillic')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
