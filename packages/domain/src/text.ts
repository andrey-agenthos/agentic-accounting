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

const CYR_DIGRAPHS: [string, string][] = [['dž', 'џ'], ['Dž', 'Џ'], ['DŽ', 'Џ'], ['lj', 'љ'], ['Lj', 'Љ'], ['LJ', 'Љ'], ['nj', 'њ'], ['Nj', 'Њ'], ['NJ', 'Њ']];
const CYR: Record<string, string> = {
  a: 'а', b: 'б', c: 'ц', č: 'ч', ć: 'ћ', d: 'д', đ: 'ђ', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'ј', k: 'к', l: 'л', m: 'м', n: 'н',
  o: 'о', p: 'п', r: 'р', s: 'с', š: 'ш', t: 'т', u: 'у', v: 'в', z: 'з', ž: 'ж',
};

/**
 * Serbian Latin to Cyrillic, for documents printed in Cyrillic (business 26.2, Q-BK-10). Word by word: a word with a
 * digit or a letter Serbian does not use (q, w, x, y) is a code or a foreign name and stays as written, so document
 * numbers, account numbers and "Wix" survive, as do Roman numerals before a dot. The digraphs lj, nj and dž become one letter.
 */
export function toCyrillic(text: string): string {
  return text.replace(/[\p{L}\p{N}]+/gu, (word, offset: number) => {
    if (/[\dqwxyQWXY]/.test(word)) return word;
    // A Roman numeral heading ("I.", "II.") stays Latin, as on the official forms.
    if (/^[IVXLC]+$/.test(word) && text[offset + word.length] === '.') return word;
    let out = word;
    for (const [lat, cyr] of CYR_DIGRAPHS) out = out.split(lat).join(cyr);
    return [...out].map((ch) => {
      const lower = ch.toLowerCase();
      const c = CYR[lower];
      if (!c) return ch;
      return ch === lower ? c : c.toUpperCase();
    }).join('');
  });
}
