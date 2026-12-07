import type { DocumentMime } from '@sp/contracts';

const ascii = (b: Uint8Array, from: number, to: number) => Buffer.from(b.subarray(from, to)).toString('latin1');

/** Type by magic bytes, never by extension (tech spec 05 §5.4). */
export function sniffMime(b: Uint8Array): DocumentMime | undefined {
  if (b.byteLength >= 5 && ascii(b, 0, 5) === '%PDF-') return 'application/pdf';
  if (b.byteLength >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.byteLength >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'image/png';
  if (b.byteLength >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (b.byteLength >= 12 && ascii(b, 4, 8) === 'ftyp' && ['heic', 'heix', 'hevc', 'mif1', 'heif'].includes(ascii(b, 8, 12))) return 'image/heic';
  return undefined;
}

export const EXTENSION: Record<DocumentMime, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
};

/** Pages of a PDF by its page objects (the browser does the same count for the dialog); an image is one page. */
export function countPages(b: Uint8Array, mime: DocumentMime): number {
  if (mime !== 'application/pdf') return 1;
  const text = Buffer.from(b).toString('latin1');
  const n = (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  return Math.max(1, n);
}
