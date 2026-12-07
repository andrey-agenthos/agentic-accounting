/**
 * Lower-case, accents folded (č ć đ š ž to ASCII), punctuation removed, whitespace collapsed. The key behind
 * "same normalized name" duplicate checks (business 16.3 R-16.2).
 */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
