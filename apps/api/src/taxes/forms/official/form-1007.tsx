import { Image, Page, Text, View } from '@react-pdf/renderer';
import { form1007Section2, formatDecimal } from '@sp/domain';
import type { Form1007Data } from '../ports';
import { RS_EMBLEM_PNG } from './emblem';
import { BLACK, Boxes, Check, HAIR, parts, text } from './kit';

/*
 * Obrazac 1007, "Poreska prijava za malog preduzetnika", portrait A4. Translated from the previous app's
 * `PrintableRsSpForm1007` (section 1 in a 3 x 4 grid, section 2 income and tax, certification, notes).
 * The label texts are the official ones and are not translated (business 23.6).
 */

const f = (px: number): number => px * 0.83; // the original is 9 px text on a 210 mm column: 9 px = 7.5 pt
const t = (px: number, bold = false) => ({ fontSize: f(px), fontWeight: bold ? ('bold' as const) : ('normal' as const), lineHeight: 1.2 });
const box = { borderColor: BLACK } as const;
const K = 0.66; // scale of the digit boxes: the original column is 794 px wide, the page 539 pt

function Field({ no, label, children, rightBorder = true, last = false, style }: { no: string; label: string; children?: React.ReactNode; rightBorder?: boolean; last?: boolean; style?: object }) {
  return (
    <View style={{ padding: 5, borderBottomWidth: last ? 0 : HAIR, borderRightWidth: rightBorder ? HAIR : 0, ...box, ...style }}>
      <Text style={{ ...t(9, true), marginBottom: 3 }}>{no}) {label}</Text>
      {children}
    </View>
  );
}

function DateBoxes({ iso }: { iso: string }) {
  const d = parts(iso);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Boxes value={d.dd} count={2} k={K} gap={0} /><Text style={t(9)}>/</Text>
      <Boxes value={d.mm} count={2} k={K} gap={0} /><Text style={t(9)}>/20</Text>
      <Boxes value={d.yy} count={2} k={K} gap={0} />
    </View>
  );
}

function Sign({ label, tall = false }: { label: string; tall?: boolean }) {
  return (
    <View style={{ padding: 3, borderBottomWidth: HAIR, ...box }}>
      <Text style={t(8)}>{label}</Text>
      <View style={{ minHeight: tall ? 48 : 22 }} />
    </View>
  );
}

export function Form1007Doc({ d }: { d: Form1007Data }) {
  const s2 = form1007Section2(d.income, d.tax, d.controlTax);
  const rows: [string, string, string, boolean][] = [
    ['1', 'Ukupno naplaćeni prihod (iznos iz kolone 10 knjige prihoda)', formatDecimal(s2.row1), true],
    ['2', 'Iznos obračunatog poreza (red 1 × 2%) ili 600 KM ako je obračunati porez manji od 600 KM *', formatDecimal(s2.row2), true],
    ['3', 'Iznos poreza koji je utvrđen u postupku kontrole', s2.row3 === '0.00' ? '' : formatDecimal(s2.row3), false],
    ['4', 'Iznos razlike poreza (red 2 minus red 3)', formatDecimal(s2.row4), true],
  ];
  return (
    <Page size="A4" style={{ padding: 28, fontFamily: 'DejaVu', color: BLACK }}>
      {/* header */}
      <View style={{ flexDirection: 'row', borderWidth: HAIR * 2, ...box }}>
        <View style={{ width: 72, padding: 6, alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, ...box }}><Image src={RS_EMBLEM_PNG} style={{ width: 44, height: 44 }} /></View>
        <View style={{ flexGrow: 1, padding: 6, alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, ...box }}><Text style={{ ...t(10, true), textAlign: 'center' }}>Republika Srpska{'\n'}Ministarstvo finansija{'\n'}Poreska uprava</Text></View>
        <View style={{ width: 120, padding: 6, alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, ...box }}><Text style={{ ...t(10, true), textAlign: 'center' }}>Obrazac 1007{'\n'}Poreska prijava{'\n'}za malog preduzetnika</Text></View>
        <View style={{ width: 62, padding: 4, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...t(8, true), marginBottom: 3 }}>BAR KOD</Text>
          <View style={{ width: '100%', height: 36, borderWidth: HAIR, ...box }} />
        </View>
      </View>

      {/* section 1 */}
      <Text style={{ ...t(10, true), textAlign: 'center', marginTop: 8, marginBottom: 3 }}>Odjeljak 1 – Podaci o malom preduzetniku</Text>
      <View style={{ borderWidth: HAIR * 2, ...box }}>
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          <View style={{ width: '33.33%', borderRightWidth: HAIR, ...box }}>
            <Field no="1" label="JMB / JIB" rightBorder={false}><Boxes value={d.jibOrJmb} count={13} k={K} gap={0} /></Field>
            <Field no="2" label="Ime i prezime" rightBorder={false}><Text style={t(9)}>{d.name}</Text></Field>
            <Field no="3" label="Adresa" rightBorder={false} last><Text style={t(9)}>{d.address}</Text></Field>
          </View>
          <View style={{ width: '33.33%', borderRightWidth: HAIR, ...box }}>
            <Field no="4" label="Vrsta prijave" rightBorder={false}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Check on={d.returnType === 'O'} k={K} /><Text style={{ ...t(9), marginLeft: 3, marginRight: 8 }}>Osnovna</Text>
                <Check on={d.returnType === 'I'} k={K} /><Text style={{ ...t(9), marginLeft: 3 }}>Izmijenjena</Text>
              </View>
            </Field>
            <Field no="5" label="Šifra opštine / grada" rightBorder={false}><Boxes value={d.municipality} count={3} k={K} gap={0} /></Field>
            <Field no="6" label="Telefon" rightBorder={false}><Text style={t(9)}>{d.phone}</Text></Field>
            <Field no="7" label="E-mail adresa" rightBorder={false} last><Text style={t(9)}>{d.email}</Text></Field>
          </View>
          <View style={{ width: '33.34%' }}>
            <View style={{ padding: 5, borderBottomWidth: HAIR, ...box }}>
              <Text style={t(9, true)}>Bar kod osnovne prijave</Text>
              <Text style={t(7)}>(popunjava se samo kod podnošenja izmijenjene prijave)</Text>
              <View style={{ marginTop: 4 }}><Boxes value={d.baseReportBarcode} count={13} k={K} gap={0} /></View>
            </View>
            <Field no="8" label="Poreski period:" rightBorder={false} last>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}><Text style={{ ...t(9, true), marginRight: 4 }}>Od</Text><DateBoxes iso={d.from} /></View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...t(9, true), marginRight: 4 }}>Do</Text><DateBoxes iso={d.to} /></View>
            </Field>
          </View>
        </View>
      </View>

      {/* section 2 */}
      <Text style={{ ...t(10, true), textAlign: 'center', marginTop: 8, marginBottom: 3 }}>Odjeljak 2 – Prihodi i obračun poreza</Text>
      <View style={{ borderWidth: HAIR * 2, ...box }}>
        <View style={{ borderBottomWidth: HAIR, padding: 3, ...box }}><Text style={{ ...t(9, true), textAlign: 'center' }}>Prihodi</Text></View>
        {rows.map(([no, label, value, bold]) => (
          <View key={no} style={{ flexDirection: 'row', borderBottomWidth: no === '4' ? 0 : HAIR, ...box }}>
            <View style={{ width: 24, padding: 3, borderRightWidth: HAIR, ...box }}><Text style={{ ...t(9), textAlign: 'center' }}>{no}</Text></View>
            <View style={{ flexGrow: 1, padding: 3, borderRightWidth: HAIR, ...box }}><Text style={t(9)}>{label}</Text></View>
            <View style={{ width: 110, padding: 3 }}><Text style={{ ...t(9, bold), textAlign: 'right' }}>{value}</Text></View>
          </View>
        ))}
      </View>

      {/* certification */}
      <Text style={{ ...t(10, true), textAlign: 'center', marginTop: 8, marginBottom: 3 }}>Ovjera</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}><Text style={t(8, true)}>Ovjera poreskog obveznika</Text><Text style={t(8, true)}>Ovjera Poreske uprave</Text></View>
      <View style={{ borderWidth: HAIR * 2, borderBottomWidth: 0, ...box }} wrap={false}>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ width: '60%', borderRightWidth: HAIR, ...box }}>
            <View style={{ padding: 5, borderBottomWidth: HAIR, ...box }}><Text style={t(8)}><Text style={t(8, true)}>Izjava:</Text> Pod moralnom, materijalnom i krivičnom odgovornošću, izjavljujem da su svi uneseni podaci u ovoj prijavi potpuno tačni i vjerodostojni.</Text></View>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ width: '72%', borderRightWidth: HAIR, ...box }}>
                <Sign label="Ime i prezime ovlaštenog lica / zakonskog zastupnika" />
                <Sign label="Potpis ovlaštenog lica / zakonskog zastupnika" />
                <Sign label="Ime i prezime lica koje je popunilo prijavu" />
                <Sign label="Potpis lica koje je popunilo prijavu" />
              </View>
              <View style={{ width: '28%' }}>
                <Sign label="Datum" />
                <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderBottomWidth: HAIR, ...box }}><Text style={{ ...t(12, true), letterSpacing: 2 }}>MP</Text></View>
              </View>
            </View>
          </View>
          <View style={{ width: '40%', backgroundColor: '#e5e5e5' }}>
            <Sign label="Datum" />
            <Sign label="Ime i prezime poreskog službenika" />
            <Sign label="Potpis poreskog službenika" tall />
          </View>
        </View>
      </View>

      <View style={{ marginTop: 8, padding: 6 }}>
        <Text style={{ ...t(8), marginBottom: 3 }}><Text style={t(8, true)}>Napomena:</Text> Mali preduzetnik koji podnosi prijave i plaća porez do 10-og u mjesecu za prethodni mjesec, a čiji godišnji porez nije manji od 600 KM, nije u obavezi podnošenja završne godišnje poreske prijave.</Text>
        <Text style={t(8)}><Text style={t(8, true)}>*</Text> Popunjava se samo prilikom podnošenja završne godišnje poreske prijave.</Text>
      </View>
    </Page>
  );
}
