import type { EmailBodyBlock, EmailPreview } from '@sp/contracts';

/*
 * The bulk send dialog shows one email as a sample for every SP in the run: the same layout, dates and periods (equal
 * for all), but every figure that differs per SP is masked digit by digit, and so are the recipient's name and the SP
 * name in the attachment's file name.
 */

const AMOUNT = /\d{1,3}(?:[.\s]\d{3})*,\d{2}|\d+(?:[.,]\d+)?\s?%/g;
const star = (s: string) => s.replace(/\d/g, '*');

export const maskAmounts = (s: string): string => s.replace(AMOUNT, star);

/** "Poštovani Zoran," → "Poštovani *****,": the salutation word stays, the name does not. */
const maskGreeting = (line: string): string => line.replace(/^(\S+\s+)(.+?)([,!]?)$/u, (_m, a: string, name: string, end: string) => a + name.replace(/[^\s]/gu, '*') + end);

export function maskBlocks(blocks: readonly EmailBodyBlock[]): EmailBodyBlock[] {
  return blocks.map((b, i) => {
    if ('table' in b) {
      return { table: { ...b.table, rows: b.table.rows.map((r) => r.map(maskAmounts)), ...(b.table.foot ? { foot: b.table.foot.map(maskAmounts) } : {}) } };
    }
    const lines = b.lines.map(maskAmounts);
    return { lines: i === 0 && lines.length > 0 ? [maskGreeting(lines[0]!), ...lines.slice(1)] : lines };
  });
}

/** `Uplatnice_AutoServis_Macak_2026-11.pdf` → `Uplatnice_***_2026-11.pdf`; a form number (`Obrazac_1002_…`) stays. */
export const maskFileName = (name: string): string =>
  name.replace(/^([^_]+_)(.+)(_\d{4}-\d{2}\.[a-z]+)$/i, (m, a: string, mid: string, b: string) => (/^\d+$/.test(mid) ? m : `${a}***${b}`));

export function maskPreview(p: EmailPreview): { subject: string; blocks: EmailBodyBlock[]; attachments: { name: string; size: number; contentType: string }[] } {
  return {
    subject: maskAmounts(p.subject),
    blocks: maskBlocks(p.blocks),
    attachments: p.attachments.map((a) => ({ name: maskFileName(a.filename), size: a.size, contentType: a.content_type })),
  };
}
