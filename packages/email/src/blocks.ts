/**
 * The body of every email as blocks: a block is a paragraph of lines or a table. The plain-text part is the blocks
 * joined with a blank line (a table as aligned columns); the HTML part renders the same blocks with React Email, so the
 * two never drift.
 */
/** `muted`: a side note (validity, settings link), drawn small and grey in HTML; the text part is the same. */
export type ParagraphBlock = { lines: string[]; muted?: boolean | undefined };
/** A table of figures (business 8.3 obligations): `align` per column, `foot` is the bold total row. */
export type TableBlock = { table: { head: string[]; rows: string[][]; foot?: string[] | undefined; align: ('left' | 'right')[] } };
export type Block = ParagraphBlock | TableBlock;
/**
 * A link the reader is meant to follow, drawn as a button in HTML. `lines` is the paragraph exactly as the plain text
 * has it (e.g. "Prihvatite poziv: https://…"), `lead` the lines shown above the button.
 */
export type ActionBlock = { action: { label: string; url: string; lead: string[]; lines: string[] } };
/** Every block a platform email may have. Bodies that are stored or previewed in the app (obligations) use `Block`. */
export type MailBlock = Block | ActionBlock;

export const para = (...lines: string[]): Block => ({ lines });
export const table = (t: TableBlock['table']): Block => ({ table: t });
export const isTable = (b: MailBlock): b is TableBlock => 'table' in b;
export const isAction = (b: MailBlock): b is ActionBlock => 'action' in b;
export const note = (...lines: string[]): Block => ({ lines, muted: true });

const URL_LINE = /^(?:(.{1,48}?):\s*)?(https?:\/\/\S+)$/;

/**
 * The first paragraph that ends in a link becomes a button: "Label: URL" takes its label from the line, a link on a
 * line of its own takes `label`. The text part does not change.
 */
export function promoteAction(blocks: MailBlock[], label: string): MailBlock[] {
  const i = blocks.findIndex((b) => !isTable(b) && !isAction(b) && URL_LINE.test(b.lines[b.lines.length - 1] ?? ''));
  if (i < 0) return blocks;
  const b = blocks[i] as ParagraphBlock;
  const m = URL_LINE.exec(b.lines[b.lines.length - 1]!)!;
  const action: ActionBlock = { action: { label: m[1]?.trim() || label, url: m[2]!, lead: b.lines.slice(0, -1), lines: b.lines } };
  return [...blocks.slice(0, i), action, ...blocks.slice(i + 1)];
}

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

export const blocksToText = (blocks: MailBlock[]): string =>
  blocks.map((b) => (isTable(b) ? tableToText(b.table) : isAction(b) ? b.action.lines.join('\n') : b.lines.join('\n'))).join('\n\n');

/** The first line of text of a body, for the inbox preview line. */
export const firstLine = (blocks: MailBlock[]): string | undefined => {
  const b = blocks.find((x) => !isTable(x) && !isAction(x)) as ParagraphBlock | undefined;
  return b?.lines[0];
};

/** `heading`: a title above the body in HTML only (a notification's title); the text part starts with the body. */
export type Composed = { subject: string; text: string; blocks: MailBlock[]; heading?: string | undefined };
