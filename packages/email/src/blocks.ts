/**
 * The body of every email as blocks: a block is a paragraph of lines or a table. The plain-text part is the blocks
 * joined with a blank line (a table as aligned columns); the HTML part renders the same blocks with React Email, so the
 * two never drift.
 */
export type ParagraphBlock = { lines: string[] };
/** A table of figures (business 8.3 obligations): `align` per column, `foot` is the bold total row. */
export type TableBlock = { table: { head: string[]; rows: string[][]; foot?: string[] | undefined; align: ('left' | 'right')[] } };
export type Block = ParagraphBlock | TableBlock;

export const para = (...lines: string[]): Block => ({ lines });
export const table = (t: TableBlock['table']): Block => ({ table: t });
export const isTable = (b: Block): b is TableBlock => 'table' in b;

/** User-written text (invoice message, notes) as blocks. Lossless: `blocksToText(userBlocks(s)) === s`. */
export const userBlocks = (text: string): Block[] => text.split('\n\n').map((p) => ({ lines: p.split('\n') }));

/** A table as plain text: columns padded to their widest cell, a rule under the header and above the total. */
export function tableToText(t: TableBlock['table']): string {
  const all = [t.head, ...t.rows, ...(t.foot ? [t.foot] : [])];
  const widths = t.head.map((_, c) => Math.max(...all.map((r) => (r[c] ?? '').length)));
  const line = (r: string[]) => r.map((cell, c) => (t.align[c] === 'right' ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join('  ').trimEnd();
  const rule = '-'.repeat(widths.reduce((a, w) => a + w, 0) + 2 * (widths.length - 1));
  return [line(t.head), rule, ...t.rows.map(line), ...(t.foot ? [rule, line(t.foot)] : [])].join('\n');
}

export const blocksToText = (blocks: Block[]): string => blocks.map((b) => (isTable(b) ? tableToText(b.table) : b.lines.join('\n'))).join('\n\n');

/** The first line of text of a body, for the inbox preview line. */
export const firstLine = (blocks: Block[]): string | undefined => {
  const b = blocks.find((x) => !isTable(x)) as ParagraphBlock | undefined;
  return b?.lines[0];
};

export type Composed = { subject: string; text: string; blocks: Block[] };
