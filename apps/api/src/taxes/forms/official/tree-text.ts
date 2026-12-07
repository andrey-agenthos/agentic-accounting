import { isValidElement, type ReactNode } from 'react';

/**
 * Walks a react-pdf element tree (our function components are pure, so they are called) and returns the text of every
 * `Text` and the `Image` markers in reading order, one entry per page. It is how the golden tests pin the PDF values
 * without a PDF text extractor.
 */
export function pageTexts(node: ReactNode): string[][] {
  const pages: string[][] = [];
  const walk = (n: ReactNode, into: string[] | null): void => {
    if (n === null || n === undefined || typeof n === 'boolean') return;
    if (typeof n === 'string' || typeof n === 'number') {
      into?.push(String(n));
      return;
    }
    if (Array.isArray(n)) {
      for (const c of n) walk(c, into);
      return;
    }
    if (!isValidElement(n)) return;
    const { type } = n;
    const props = n.props as { children?: ReactNode; src?: string };
    if (typeof type === 'function') {
      walk((type as (p: unknown) => ReactNode)(props), into);
      return;
    }
    const name = String((type as { displayName?: string })?.displayName ?? type);
    if (name === 'PAGE') {
      const page: string[] = [];
      pages.push(page);
      walk(props.children, page);
      return;
    }
    if (name === 'IMAGE') into?.push('[image]');
    if (name === 'TEXT' && into) {
      // One entry per Text element: its strings (and nested Text) joined, line breaks as a space.
      const parts: string[] = [];
      walk(props.children, parts);
      const joined = parts.join('').replace(/\s*\n\s*/g, ' ').trim();
      if (joined) into.push(joined);
      return;
    }
    walk(props.children, into);
  };
  walk(node, null);
  return pages;
}
