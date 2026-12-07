const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export const xmlDate = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Tiny writer: elements with text or none (`<A/>`), one-space indent per level, UTF-8, `\n` line ends. */
export type XmlNode = [name: string, value: string | XmlNode[] | undefined];
export function writeXml(root: XmlNode): string {
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const walk = ([name, value]: XmlNode, depth: number): void => {
    const pad = ' '.repeat(depth);
    if (Array.isArray(value)) {
      lines.push(`${pad}<${name}>`);
      for (const c of value) walk(c, depth + 1);
      lines.push(`${pad}</${name}>`);
    } else if (value === undefined || value === '') lines.push(`${pad}<${name}/>`);
    else lines.push(`${pad}<${name}>${esc(value)}</${name}>`);
  };
  walk(root, 0);
  return `${lines.join('\n')}\n`;
}
