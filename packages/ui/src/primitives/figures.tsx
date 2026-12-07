import {
  currencyLabel,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatInteger,
  formatPercent,
  formatShortDate,
} from '@sp/domain';
import type { ReactNode } from 'react';
import { cn } from '../cn';

/**
 * The ONLY way to render a figure (business spec 21.1, tech spec 06 §6.6): numbers, amounts, dates,
 * percentages, codes. One distinct typeface (JetBrains Mono, tabular digits) everywhere.
 */
export function Figure({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-figures', className)}>{children}</span>;
}

export function Money({
  amount,
  currency = 'BAM',
  tone,
  className,
  sign,
}: {
  amount: string;
  currency?: string;
  tone?: 'in' | 'out' | 'auto';
  className?: string;
  sign?: boolean;
}) {
  const negative = amount.startsWith('-');
  const color =
    tone === 'in' ? 'text-money-in' : tone === 'out' ? 'text-money-out' : tone === 'auto' ? (negative ? 'text-money-out' : '') : '';
  const text = formatDecimal(amount, 2);
  return (
    <span className={cn('font-figures whitespace-nowrap', color, className)}>
      {sign && !negative && Number(amount) > 0 ? '+' : ''}
      {text}
      <span className="ml-1 text-[0.75em] text-fg-faint">{currencyLabel(currency)}</span>
    </span>
  );
}

export function NumberText({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  return <Figure className={className}>{decimals === 0 ? formatInteger(value) : formatDecimal(value, decimals)}</Figure>;
}

export function DateText({ value, short, className }: { value: string; short?: boolean; className?: string }) {
  return <Figure className={className}>{short ? formatShortDate(value) : formatDate(value)}</Figure>;
}

export function DateTimeText({ value, className }: { value: string; className?: string }) {
  return <Figure className={className}>{formatDateTime(value)}</Figure>;
}

export function Percent({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  return <Figure className={className}>{formatPercent(value, decimals)}</Figure>;
}

/** Invoice numbers, account numbers, JIB, reference numbers. */
export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return <Figure className={cn('text-[0.95em]', className)}>{children}</Figure>;
}
