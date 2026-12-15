import { createRequire } from 'node:module';
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import type { PdfModel } from './model';

const require = createRequire(import.meta.url);
let fontsReady = false;
/** DejaVu carries the Latin-Extended letters of Bosnian (č ć đ š ž) and embeds as a real text font, so the text stays selectable. */
function registerFonts(): void {
  if (fontsReady) return;
  Font.register({
    family: 'DejaVu',
    fonts: [
      { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf') },
      { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'), fontWeight: 'bold' },
    ],
  });
  Font.registerHyphenationCallback((w) => [w]);
  fontsReady = true;
}

const COL = { pos: '7%', description: '43%', qty: '10%', unit: '9%', price: '15%', amount: '16%', vat: '0%' } as const;
/** With a PDV column (an SP in PDV) the description gives up the room. */
const COL_VAT = { pos: '6%', description: '37%', qty: '9%', unit: '8%', price: '14%', amount: '16%', vat: '10%' } as const;
const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 54, paddingHorizontal: 36, fontFamily: 'DejaVu', fontSize: 8.5, color: '#111', lineHeight: 1.35 },
  top: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  issuer: { width: '55%' },
  issuerName: { fontSize: 11, fontWeight: 'bold', marginBottom: 2 },
  logo: { maxWidth: 120, maxHeight: 54, marginBottom: 6, objectFit: 'contain' },
  titleBox: { width: '40%', alignItems: 'flex-end' },
  title: { fontSize: 18, fontWeight: 'bold' },
  number: { fontSize: 12, fontWeight: 'bold', marginTop: 2 },
  factRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 2 },
  factLabel: { color: '#555', marginRight: 6 },
  customer: { marginBottom: 16, width: '55%' },
  heading: { fontSize: 7.5, fontWeight: 'bold', textTransform: 'uppercase', color: '#555', marginBottom: 3 },
  th: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 3 },
  tr: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 3, borderBottomWidth: 0.4, borderBottomColor: '#bbb' },
  right: { textAlign: 'right' },
  totals: { marginTop: 10, alignItems: 'flex-end' },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', width: '48%', paddingVertical: 2 },
  block: { marginTop: 14 },
  payRow: { flexDirection: 'row', paddingVertical: 1.5 },
  payLabel: { width: '28%', color: '#555' },
  tail: { marginTop: 12, color: '#444' },
  footer: { position: 'absolute', bottom: 22, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: '#666' },
});

function Table({ m }: { m: PdfModel }) {
  const modern = m.template === 'modern';
  const head = modern ? { backgroundColor: m.accent, color: '#fff' } : { borderBottomWidth: 1.2, borderBottomColor: m.accent };
  const cols = m.columns.vat ? COL_VAT : COL;
  const cell = (key: keyof typeof COL, text: string, right = false, bold = false) => (
    <Text key={key} style={[{ width: cols[key] }, right ? s.right : {}, bold ? { fontWeight: 'bold' } : {}]}>{text}</Text>
  );
  return (
    <View>
      <View fixed style={[s.th, head]}>
        {cell('pos', m.columns.pos, false, true)}{cell('description', m.columns.description, false, true)}{cell('qty', m.columns.qty, true, true)}
        {cell('unit', m.columns.unit, false, true)}{cell('price', m.columns.price, true, true)}
        {m.columns.vat ? cell('vat', m.columns.vat, true, true) : null}{cell('amount', m.columns.amount, true, true)}
      </View>
      {m.rows.map((r) => (
        <View key={r.pos} wrap={false} style={s.tr}>
          {cell('pos', r.pos)}{cell('description', r.description)}{cell('qty', r.qty, true)}{cell('unit', r.unit)}{cell('price', r.price, true)}{r.vat !== undefined ? cell('vat', r.vat, true) : null}{cell('amount', r.amount, true)}
        </View>
      ))}
    </View>
  );
}

/** One layout, two looks: Klasični (rule under the header, accent title) and Moderni (filled header band). */
export function InvoiceDocument({ m }: { m: PdfModel }) {
  const modern = m.template === 'modern';
  return (
    <Document title={`${m.title} ${m.numberLine}`.trim()} author={m.issuer[0] ?? ''}>
      <Page size="A4" style={s.page}>
        <View style={[s.top, modern ? { backgroundColor: m.accent, marginHorizontal: -36, marginTop: -36, padding: 36, paddingBottom: 20, color: '#fff' } : {}]}>
          <View style={s.issuer}>
            {m.logo ? <Image src={m.logo} style={s.logo} /> : null}
            {m.issuer.map((line, i) => <Text key={i} style={i === 0 ? s.issuerName : {}}>{line}</Text>)}
          </View>
          <View style={s.titleBox}>
            <Text style={[s.title, modern ? {} : { color: m.accent }]}>{m.title}</Text>
            <Text style={s.number}>{m.numberLine}</Text>
            {m.facts.map((fact) => (
              <View key={fact.label} style={s.factRow}>
                <Text style={[s.factLabel, modern ? { color: '#fff' } : {}]}>{fact.label}:</Text>
                <Text>{fact.value}</Text>
              </View>
            ))}
          </View>
        </View>
        <View style={s.customer}>
          <Text style={s.heading}>{m.customerHeading}</Text>
          {m.customer.map((line, i) => <Text key={i} style={i === 0 ? { fontWeight: 'bold', fontSize: 10 } : {}}>{line}</Text>)}
        </View>
        <Table m={m} />
        <View wrap={false}>
          <View style={s.totals}>
            {m.totals.map((tt) => (
              <View key={tt.label} style={[s.totalRow, tt.strong ? { borderTopWidth: 1.2, borderTopColor: m.accent, paddingTop: 4 } : {}]}>
                <Text style={tt.strong ? { fontWeight: 'bold', fontSize: 10.5 } : {}}>{tt.label}</Text>
                <Text style={tt.strong ? { fontWeight: 'bold', fontSize: 10.5 } : {}}>{tt.value}</Text>
              </View>
            ))}
          </View>
          {m.payment.length > 0 ? (
            <View style={s.block}>
              <Text style={s.heading}>{m.paymentHeading}</Text>
              {m.payment.map((p) => (
                <View key={p.label} style={s.payRow}><Text style={s.payLabel}>{p.label}</Text><Text style={{ fontWeight: 'bold' }}>{p.value}</Text></View>
              ))}
            </View>
          ) : null}
          {m.notes ? (
            <View style={s.block}>
              <Text style={s.heading}>{m.notes.heading}</Text>
              <Text>{m.notes.text}</Text>
            </View>
          ) : null}
          {m.tail.map((line, i) => <Text key={i} style={s.tail}>{line}</Text>)}
        </View>
        <View fixed style={s.footer}>
          <Text>{m.footer ?? ''}</Text>
          <Text render={({ pageNumber, totalPages }) => m.pageLabel(pageNumber, totalPages)} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderInvoicePdf(m: PdfModel): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<InvoiceDocument m={m} />);
}
