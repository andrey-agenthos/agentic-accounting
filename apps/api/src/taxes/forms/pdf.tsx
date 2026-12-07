import { createRequire } from 'node:module';
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import type { FormModel } from './ports';

const require = createRequire(import.meta.url);
let fontsReady = false;
/** DejaVu carries the Latin-Extended letters of Bosnian (č ć đ š ž); the PDF standard fonts do not. */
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

const s = StyleSheet.create({
  page: { padding: 32, fontFamily: 'DejaVu', fontSize: 8.5, color: '#111' },
  title: { fontSize: 14, fontWeight: 'bold', marginBottom: 4 },
  notice: { fontSize: 7, color: '#666', marginBottom: 12 },
  heading: { fontSize: 10, fontWeight: 'bold', marginTop: 10, marginBottom: 4, borderBottomWidth: 0.75, borderBottomColor: '#111', paddingBottom: 2 },
  field: { flexDirection: 'row', paddingVertical: 2.5, borderBottomWidth: 0.25, borderBottomColor: '#bbb' },
  label: { width: '42%', color: '#444' },
  value: { width: '58%', fontWeight: 'bold' },
  row: { flexDirection: 'row', borderBottomWidth: 0.25, borderBottomColor: '#bbb', paddingVertical: 2.5 },
  th: { fontWeight: 'bold', backgroundColor: '#eee' },
});

/** Draws a `FormModel`; no layout decision is taken from data other than the model itself. */
export async function renderModelToPdf(model: FormModel): Promise<Buffer> {
  registerFonts();
  const doc = (
    <Document title={model.title} author="SP">
      <Page size="A4" orientation={model.tables.some((x) => x.columns.length > 8) ? 'landscape' : 'portrait'} style={s.page}>
        <Text style={s.title}>{model.title}</Text>
        <Text style={s.notice}>{model.notice}</Text>
        {model.sections.map((sec) => (
          <View key={sec.heading} wrap={false}>
            <Text style={s.heading}>{sec.heading}</Text>
            {sec.fields.map((f) => (
              <View key={f.label} style={s.field}>
                <Text style={s.label}>{f.label}</Text>
                <Text style={s.value}>{f.value}</Text>
              </View>
            ))}
          </View>
        ))}
        {model.tables.map((tb) => (
          <View key={tb.heading} wrap={false}>
            <Text style={s.heading}>{tb.heading}</Text>
            <View style={[s.row, s.th]}>
              {tb.columns.map((c, i) => (
                <Text key={i} style={{ width: `${100 / tb.columns.length}%` }}>{c}</Text>
              ))}
            </View>
            {tb.rows.map((r, ri) => (
              <View key={ri} style={s.row}>
                {r.map((c, i) => (
                  <Text key={i} style={{ width: `${100 / tb.columns.length}%` }}>{c}</Text>
                ))}
              </View>
            ))}
          </View>
        ))}
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
