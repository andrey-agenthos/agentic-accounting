import { toCyrillic } from '@sp/domain';
import { Document, Page, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { formatDecimal } from '@sp/domain';
import { registerFonts } from '../../taxes/forms/official/fonts';

/**
 * The official book forms of business 26 (`spec/resources/Prilog-Knjiga-*.docx`) on A4 landscape: the taxpayer header,
 * then per part a table with the form's column titles and numbers. Every page starts with "Doneseno stanje" (the sums
 * of the pages before) and ends with "Ukupno za prenos" (the sums through that page); a storno row keeps its number and
 * is printed struck through (AC-13.3). Latin script; Cyrillic is an option still to decide (Q-BK-10).
 */

export type BookColumn = {
  key: string;
  /** The form's column number ("5"). */
  no: string;
  title: string;
  /** Columns that share a group get one header cell above their titles ("Plaćeni rashodi"). */
  group?: string;
  /** Relative width. */
  w: number;
  /** Money columns are right-aligned and, unless `sum` is false (a running balance), summed in the carry rows. */
  money?: boolean;
  sum?: boolean;
};

export type BookRow = { cells: Record<string, string | null>; storno?: boolean };

export type BookPart = {
  title?: string;
  columns: BookColumn[];
  rows: BookRow[];
  /** "Doneseno stanje" of the first page: the opening state, zero when absent. */
  opening?: Record<string, string>;
  /** The column the carry-row labels go in. */
  labelKey: string;
};

export type BookModel = {
  /** Latin by default; Cyrillic transliterates the labels, names and descriptions, never codes or numbers (Q-BK-10). */
  script?: 'LATIN' | 'CYRILLIC';
  title: string;
  year: number;
  taxpayer: { owner: string; jmbg: string; homeAddress: string };
  shop: { name: string; address: string; activity: string; activityCode: string; jib: string };
  parts: BookPart[];
};

const ROWS_PER_PAGE = 22;
const WIDTH = 802; // A4 landscape less 20 pt margins
const LINE = 0.6;
const FONT = 6.8;

const sums = (c: BookColumn): boolean => !!c.money && c.sum !== false;
/** Sums in whole cents: exact for two-decimal money strings, no float drift. */
const cents = (v: string | null | undefined): number => (v ? Math.round(Number(v) * 100) : 0);
const fromCents = (c: number): string => (c / 100).toFixed(2);
const sumInto = (acc: Record<string, number>, row: BookRow, cols: BookColumn[]): void => {
  if (row.storno) return;
  for (const c of cols) if (sums(c)) acc[c.key] = (acc[c.key] ?? 0) + cents(row.cells[c.key]);
};
const money = (v: string | null | undefined): string => (v === null || v === undefined || v === '' ? '' : formatDecimal(v, 2));

function Cell({ w, children, align = 'left', bold = false, strike = false, h, fill }: { w: number; children?: string; align?: 'left' | 'right' | 'center'; bold?: boolean; strike?: boolean; h?: number; fill?: string }) {
  return (
    <View style={{ width: w, minHeight: h, borderRightWidth: LINE, borderBottomWidth: LINE, borderColor: '#000', paddingHorizontal: 2, paddingVertical: 1.5, justifyContent: 'center', backgroundColor: fill }}>
      <Text style={{ fontSize: FONT, fontWeight: bold ? 'bold' : 'normal', textAlign: align, textDecoration: strike ? 'line-through' : 'none' }}>{children ?? ''}</Text>
    </View>
  );
}

function Header({ cols, widths }: { cols: BookColumn[]; widths: number[] }) {
  // Runs of columns: a grouped run is a group cell over its titles; a lone column spans both levels.
  const runs: { group?: string; idx: number[] }[] = [];
  cols.forEach((c, i) => {
    const last = runs[runs.length - 1];
    if (c.group && last?.group === c.group) last.idx.push(i);
    else runs.push(c.group ? { group: c.group, idx: [i] } : { idx: [i] });
  });
  return (
    <View fixed>
      <View style={{ flexDirection: 'row', borderTopWidth: LINE, borderLeftWidth: LINE, borderColor: '#000' }}>
        {runs.map((r, ri) =>
          r.group ? (
            <View key={ri}>
              <Cell w={r.idx.reduce((a, i) => a + widths[i]!, 0)} align="center" bold fill="#f1f1f1">{r.group}</Cell>
              <View style={{ flexDirection: 'row' }}>
                {r.idx.map((i) => <Cell key={i} w={widths[i]!} align="center" bold h={30} fill="#f1f1f1">{cols[i]!.title}</Cell>)}
              </View>
            </View>
          ) : (
            <Cell key={ri} w={widths[r.idx[0]!]!} align="center" bold h={42} fill="#f1f1f1">{cols[r.idx[0]!]!.title}</Cell>
          ),
        )}
      </View>
      <View style={{ flexDirection: 'row', borderLeftWidth: LINE, borderColor: '#000' }}>
        {cols.map((c, i) => <Cell key={i} w={widths[i]!} align="center" fill="#f1f1f1">{c.no}</Cell>)}
      </View>
    </View>
  );
}

function CarryRow({ label, cols, widths, totals, labelKey }: { label: string; cols: BookColumn[]; widths: number[]; totals: Record<string, number>; labelKey: string }) {
  const sumsOf = sums;
  return (
    <View style={{ flexDirection: 'row', borderLeftWidth: LINE, borderColor: '#000' }} wrap={false}>
      {cols.map((c, i) => (
        <Cell key={i} w={widths[i]!} bold align={c.money ? 'right' : 'left'} fill="#fafafa">
          {c.key === labelKey ? label : sumsOf(c) ? money(fromCents(totals[c.key] ?? 0)) : ''}
        </Cell>
      ))}
    </View>
  );
}

function TaxpayerHeader({ m }: { m: BookModel }) {
  const L = labeler(m.script);
  const line = (label: string, value: string) => (
    <View style={{ flexDirection: 'row', borderBottomWidth: LINE, borderColor: '#000' }}>
      <Text style={{ width: 190, fontSize: 7, paddingVertical: 2 }}>{label}</Text>
      <Text style={{ flex: 1, fontSize: 7.5, fontWeight: 'bold', paddingVertical: 2 }}>{value}</Text>
    </View>
  );
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ fontSize: 8, fontWeight: 'bold', marginBottom: 4 }}>{L('OSNOVNI PODACI O PORESKOM OBVEZNIKU')}</Text>
      <View style={{ flexDirection: 'row', gap: 24 }}>
        <View style={{ flex: 1 }}>
          {line(L('IME I PREZIME'), m.taxpayer.owner)}
          {line(L('JEDINSTVENI MATIČNI BROJ GRAĐANINA'), m.taxpayer.jmbg)}
          {line(L('ADRESA STANOVANJA'), m.taxpayer.homeAddress)}
        </View>
        <View style={{ flex: 1 }}>
          {line(L('NAZIV'), m.shop.name)}
          {line(L('ADRESA'), m.shop.address)}
          {line(L('DJELATNOST'), m.shop.activity)}
          {line(L('ŠIFRA DJELATNOSTI'), m.shop.activityCode)}
          {line(L('JIB'), m.shop.jib)}
        </View>
      </View>
    </View>
  );
}

/** Columns whose cells are words (names, descriptions), transliterated in a Cyrillic book; the rest are codes and figures. */
const PROSE = new Set(['description', 'party']);
const labeler = (script: BookModel['script']) => (text: string): string => (script === 'CYRILLIC' ? toCyrillic(text) : text);

/** The model in its script: titles, headings, the taxpayer block and prose cells. */
function inScript(m: BookModel): BookModel {
  if (m.script !== 'CYRILLIC') return m;
  const L = labeler(m.script);
  return {
    ...m, title: L(m.title),
    taxpayer: { ...m.taxpayer, owner: L(m.taxpayer.owner), homeAddress: L(m.taxpayer.homeAddress) },
    shop: { ...m.shop, name: L(m.shop.name), address: L(m.shop.address), activity: L(m.shop.activity) },
    parts: m.parts.map((p) => ({
      ...p, ...(p.title ? { title: L(p.title) } : {}),
      columns: p.columns.map((c) => ({ ...c, title: L(c.title), ...(c.group ? { group: L(c.group) } : {}) })),
      rows: p.rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, v && (PROSE.has(k) || v === 'otpis' || v === 'poč. stanje') ? L(v) : v])) })),
    })),
  };
}

export async function renderBookPdf(input: BookModel): Promise<Buffer> {
  registerFonts();
  const m = inScript(input);
  const L = labeler(m.script);
  const pages: { part: BookPart; partIndex: number; rows: BookRow[]; brought: Record<string, number>; carried: Record<string, number>; first: boolean }[] = [];
  m.parts.forEach((part, partIndex) => {
    const acc: Record<string, number> = {};
    for (const c of part.columns) if (sums(c)) acc[c.key] = cents(part.opening?.[c.key]);
    const chunks = part.rows.length === 0 ? [[]] : Array.from({ length: Math.ceil(part.rows.length / ROWS_PER_PAGE) }, (_, i) => part.rows.slice(i * ROWS_PER_PAGE, (i + 1) * ROWS_PER_PAGE));
    chunks.forEach((rows, i) => {
      const brought = { ...acc };
      for (const r of rows) sumInto(acc, r, part.columns);
      pages.push({ part, partIndex, rows, brought, carried: { ...acc }, first: partIndex === 0 && i === 0 });
    });
  });
  const doc = (
    <Document title={`${m.title} ${m.year}`} author="SP">
      {pages.map((p, pi) => {
        const total = p.part.columns.reduce((a, c) => a + c.w, 0);
        const widths = p.part.columns.map((c) => Math.floor((c.w / total) * WIDTH * 100) / 100);
        return (
          <Page key={pi} size="A4" orientation="landscape" style={{ padding: 20, fontFamily: 'DejaVu', color: '#000' }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: 'bold' }}>{m.title.toUpperCase()}</Text>
              <Text style={{ fontSize: 8 }}>{`${m.year} · ${m.shop.name} · ${pi + 1}/${pages.length}`}</Text>
            </View>
            {p.first ? <TaxpayerHeader m={m} /> : null}
            {p.part.title ? <Text style={{ fontSize: 8.5, fontWeight: 'bold', marginBottom: 4 }}>{p.part.title}</Text> : null}
            <Header cols={p.part.columns} widths={widths} />
            <CarryRow label={L("Doneseno stanje")} cols={p.part.columns} widths={widths} totals={p.brought} labelKey={p.part.labelKey} />
            {p.rows.map((r, ri) => (
              <View key={ri} style={{ flexDirection: 'row', borderLeftWidth: LINE, borderColor: '#000' }} wrap={false}>
                {p.part.columns.map((c, ci) => (
                  <Cell key={ci} w={widths[ci]!} align={c.money ? 'right' : 'left'} strike={!!r.storno && ci > 0}>
                    {c.money ? money(r.cells[c.key]) : (r.cells[c.key] ?? '')}
                  </Cell>
                ))}
              </View>
            ))}
            <CarryRow label={L("Ukupno za prenos")} cols={p.part.columns} widths={widths} totals={p.carried} labelKey={p.part.labelKey} />
          </Page>
        );
      })}
    </Document>
  );
  return renderToBuffer(doc);
}
