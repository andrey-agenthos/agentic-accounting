/**
 * The body of every email as blocks: a block is a paragraph of lines. The plain-text part is the lines joined with `\n`
 * and the blocks with a blank line; the HTML part renders the same blocks with React Email, so the two never drift.
 */
export type Block = { lines: string[] };

export const para = (...lines: string[]): Block => ({ lines });

/** User-written text (invoice message, notes) as blocks. Lossless: `blocksToText(userBlocks(s)) === s`. */
export const userBlocks = (text: string): Block[] => text.split('\n\n').map((p) => ({ lines: p.split('\n') }));

export const blocksToText = (blocks: Block[]): string => blocks.map((b) => b.lines.join('\n')).join('\n\n');

export type Composed = { subject: string; text: string; blocks: Block[] };
