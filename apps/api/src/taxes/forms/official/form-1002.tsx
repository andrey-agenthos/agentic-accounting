import { Image, Page, Text, View } from '@react-pdf/renderer';
import { form1002PageOneTotals, formatDecimal, sumDl6, vpCode10 } from '@sp/domain';
import type { Form1002Data } from '../ports';
import { RS_EMBLEM_PNG } from './emblem';
import { BLACK, Boxes, Cell, Check, HAIR, parts, Radio, text, u } from './kit';

/*
 * Obrazac 1002, "Mjesečna prijava poreza po odbitku", as the sole proprietor files it for contributions (DL6 annex).
 * Translated from the previous app's HTML (`PrintableRsSpForm1002Page1/Page2`, `RsForm1002Main*`, `rsSpForm1002Shared`).
 * The label texts are the official ones and are not translated (business 23.6): they are not UI strings.
 */

const DL6_ROWS = 16;
const money = (v: string): string => formatDecimal(v);

const ACTIVITY_RADIOS: { key: Form1002Data['activity'] | 'SELF'; label: string }[] = [
  { key: 'PRIMARY', label: 'osnovna' }, { key: 'SUPPLEMENTARY', label: 'dopunska' }, { key: 'ADDITIONAL', label: 'dodatna' }, { key: 'SELF', label: 'samostalno zanimanje' },
];

function Labelled({ no, label, value }: { no: string; label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginBottom: u(3) }}>
      <Text style={text(9, true)}>{no} </Text>
      <Text style={text(9)}>{label} </Text>
      <View style={{ flexGrow: 1, borderBottomWidth: HAIR, borderBottomColor: BLACK, minHeight: u(12), paddingLeft: u(2) }}>
        <Text style={text(9)}>{value}</Text>
      </View>
    </View>
  );
}

function PeriodBoxes({ from, to }: { from: string; to: string }) {
  const f = parts(from);
  const t = parts(to);
  const sm = { w: 18, h: 22, fs: 10 } as const;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
      <Boxes value={f.dd} count={2} {...sm} />
      <Text style={text(9)}>/</Text>
      <Boxes value={f.mm} count={2} {...sm} />
      <Text style={{ ...text(9), marginHorizontal: u(4) }}>-</Text>
      <Boxes value={t.dd} count={2} {...sm} />
      <Text style={text(9)}>/</Text>
      <Boxes value={t.mm} count={2} {...sm} />
      <Text style={text(9)}>/20</Text>
      <Boxes value={t.yy} count={2} {...sm} />
    </View>
  );
}

function Header({ d }: { d: Form1002Data }) {
  const sub = parts(d.submissionDate);
  return (
    <View style={{ flexDirection: 'row' }}>
      {/* left: emblem + authority, form name */}
      <View style={{ width: u(175), borderRightWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK }}>
        <View style={{ flexDirection: 'row', flexGrow: 1, borderBottomWidth: HAIR, borderColor: BLACK }}>
          <View style={{ width: u(84), borderRightWidth: HAIR, borderColor: BLACK, alignItems: 'center', justifyContent: 'center', padding: u(2) }}>
            <Image src={RS_EMBLEM_PNG} style={{ width: u(64), height: u(64) }} />
          </View>
          <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...text(9, true), textAlign: 'center' }}>Republika Srpska{'\n'}Ministarstvo finansija{'\n'}Poreska uprava</Text>
          </View>
        </View>
        <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: u(2) }}>
          <Text style={{ ...text(9, true), textAlign: 'center' }}>Obrazac 1002{'\n'}Mjesečna prijava poreza po odbitku</Text>
        </View>
      </View>

      {/* 1-6: employer */}
      <View style={{ flexGrow: 1, flexBasis: 0, padding: u(4), borderRightWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: HAIR, borderColor: BLACK, paddingBottom: u(3), marginBottom: u(3) }}>
          <Text style={text(9, true)}>1. </Text>
          <Text style={text(9)}>Poslodavac iz kožarske ili tekstilne industrije  NE </Text>
          <Check on w={12} h={12} />
          <Text style={text(9)}>  DA </Text>
          <Check on={false} w={12} h={12} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: HAIR, borderColor: BLACK, paddingBottom: u(3), marginBottom: u(3) }}>
          <Text style={{ ...text(9), width: u(110) }}><Text style={text(9, true)}>2. </Text>Način obavljanja samostalne djelatnosti:</Text>
          <View>
            {ACTIVITY_RADIOS.map((r) => (
              <View key={r.key} style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginBottom: u(1) }}>
                <Text style={text(9)}>{r.label} </Text>
                <Radio on={r.key === d.activity} />
              </View>
            ))}
          </View>
        </View>
        <Text style={text(9, true)}>3. <Text style={{ fontWeight: 'normal' }}>JIB/JMB poslodavca:</Text></Text>
        <View style={{ alignItems: 'center', marginBottom: u(3) }}><Boxes value={d.payerJib} count={13} /></View>
        <Labelled no="3.1." label="Naziv poslodavca:" value={d.name} />
        <Labelled no="4." label="Adresa poslodavca:" value={d.address} />
        <Labelled no="5." label="Telefon:" value={d.phone} />
        <Labelled no="6." label="Imejl-adresa:" value={d.email || '-'} />
      </View>

      {/* 7-10: municipality, periods, filing date */}
      <View style={{ width: u(350), padding: u(4), borderRightWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK }}>
        <View style={{ flexDirection: 'row', borderBottomWidth: HAIR, borderColor: BLACK, paddingBottom: u(3), marginBottom: u(3) }}>
          <View style={{ width: '50%' }}>
            <Text style={text(9, true)}>7. Šifra opštine/grada</Text>
            <View style={{ alignItems: 'center' }}><Boxes value={d.municipality} count={3} /></View>
          </View>
          <View style={{ width: '50%', paddingLeft: u(3) }}>
            <Text style={text(9, true)}>Naziv opštine/grada</Text>
            <Text style={text(9)}>{d.municipalityName}</Text>
          </View>
        </View>
        <View style={{ borderBottomWidth: HAIR, borderColor: BLACK, paddingBottom: u(3), marginBottom: u(3) }}>
          <Text style={text(9, true)}>8. Poreski period:</Text>
          <PeriodBoxes from={d.from} to={d.to} />
        </View>
        <View style={{ borderBottomWidth: HAIR, borderColor: BLACK, paddingBottom: u(3), marginBottom: u(3) }}>
          <Text style={text(9, true)}>9. Isplata za period:</Text>
          <PeriodBoxes from={d.from} to={d.to} />
        </View>
        <Text style={text(9, true)}>10. Datum podnošenja prijave:</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
          <Boxes value={sub.dd} count={2} /><Text style={text(9)}>/</Text><Boxes value={sub.mm} count={2} /><Text style={text(9)}>/20</Text><Boxes value={sub.yy} count={2} />
        </View>
      </View>

      {/* 11-14: return kind and purpose */}
      <View style={{ width: u(265), padding: u(4), borderRightWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: u(3) }}>
          <Text style={text(9, true)}>11. Vrsta prijave</Text>
          <View style={{ flexDirection: 'row' }}>
            <View style={{ alignItems: 'center', marginRight: u(8) }}><Text style={text(9, true)}>11.1. osnovna</Text><Check on={d.returnType === 'O'} /></View>
            <View style={{ alignItems: 'center' }}><Text style={text(9, true)}>11.2. izmijenjena</Text><Check on={d.returnType === 'I'} /></View>
          </View>
        </View>
        <View style={{ borderTopWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK, paddingVertical: u(3) }}>
          <Text style={{ ...text(11, true), textAlign: 'center' }}>PRIJAVA</Text>
        </View>
        <View style={{ flexDirection: 'row', borderBottomWidth: HAIR, borderColor: BLACK, paddingVertical: u(3) }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '50%', paddingRight: u(3) }}><Text style={text(9, true)}>12. Porez na dohodak</Text><Check on={false} w={10} h={10} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '50%', paddingLeft: u(3), borderLeftWidth: HAIR, borderColor: BLACK }}><Text style={text(9, true)}>13. Po nalogu inspektora</Text><Check on={false} w={10} h={10} /></View>
        </View>
        {([['14. Doprinosa', true, true], ['14.1 Primanje isplaćeno:', false, false], ['14.2 Prim. djelimično isplać.', false, false], ['14.3 Primanje nije isplaćeno:', true, false]] as const).map(([label, on, bold]) => (
          <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: u(3) }}>
            <Text style={text(9, bold)}>{label}</Text>
            <Check on={on} w={48} h={20} />
          </View>
        ))}
      </View>

      {/* barcode area */}
      <View style={{ width: u(205), borderBottomWidth: HAIR, borderColor: BLACK }}>
        <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderBottomWidth: HAIR, borderColor: BLACK }}><Text style={text(18, true)}>BAR-KOD</Text></View>
        <View style={{ flexGrow: 1, padding: u(4) }}>
          <Text style={{ ...text(9, true), marginBottom: u(3) }}>15. Bar-kod osnovne prijave:</Text>
          <Boxes value="" count={13} w={14} h={17} fs={9} gap={0} />
        </View>
      </View>
    </View>
  );
}

/** Column widths of the 17-column table of page 1 (CSS px of the original, scaled to fill the row). */
const COLS = [30, 120, 120, 35, 35, 80, 45, 45, 45, 45, 50, 60, 70, 60, 50, 55, 60];
const COL_SUM = COLS.reduce((a, b) => a + b, 0);
const W = COLS.map((c) => `${((c / COL_SUM) * 100).toFixed(3)}%`);
const span = (from: number, to: number): string => `${(COLS.slice(from, to + 1).reduce((a, b) => a + b, 0) / COL_SUM * 100).toFixed(3)}%`;

function TableHeader() {
  const H = 30;
  const tall = (i: number, label: string) => <Cell key={i} w={W[i]!} h={H * 2} align="center" bold fs={9} fill="#f3f4f6">{label}</Cell>;
  const group = (from: number, to: number, title: string, subs: string[]) => (
    <View key={title} style={{ width: span(from, to) }}>
      <Cell w="100%" h={H} align="center" bold fs={9} fill="#f3f4f6">{title}</Cell>
      <View style={{ flexDirection: 'row' }}>
        {subs.map((s, k) => <Cell key={k} w={`${100 / subs.length}%`} h={H} align="center" bold fs={9} fill="#f3f4f6">{s}</Cell>)}
      </View>
    </View>
  );
  return (
    <View>
      <View style={{ flexDirection: 'row', borderTopWidth: HAIR * 2, borderColor: BLACK }}>
        {tall(0, 'Red.\nbr.')}{tall(1, 'Ime i prezime zaposlenog')}{tall(2, 'JMB/JIB zaposlenog')}{tall(3, 'Opština')}{tall(4, 'Radni sati')}
        {tall(5, 'Mjesečno bruto primanje po osnovu radnog odnosa')}
        {group(6, 9, 'Doprinosi', ['PIO\n(6 · %)', 'ZO\n(6 · %)', 'DZ\n(6 · %)', 'ZN\n(6 · %)'])}
        {tall(10, 'Ukupno doprinosi')}
        {group(11, 12, 'Odbici od poreske osnovice', ['Osnovni lični odbitak', 'Odbici od poreske osnovice sa uvjerenja poreske kartice'])}
        {tall(13, 'Osnovica za obračun poreza\n(6 – 12 – 13)')}{tall(14, 'Porez na dohodak\n(14 · %)')}{tall(15, 'Neto plata\n(6 –11 – 15)')}{tall(16, 'Neoporezivo lično primanje')}
      </View>
      <View style={{ flexDirection: 'row', borderBottomWidth: HAIR * 2, borderColor: BLACK }}>
        {COLS.map((_, i) => <Cell key={i} w={W[i]!} align="center" bold fs={8} fill="#f3f4f6">{String(i + 1)}</Cell>)}
      </View>
    </View>
  );
}

function Page1Table({ d }: { d: Form1002Data }) {
  const totals = form1002PageOneTotals(sumDl6(d.rows));
  const sums = [totals.gross, totals.pio, totals.zo, totals.dz, totals.zn, totals.contributions, totals.deductionPersonal, totals.deductionCard, totals.taxBase, totals.incomeTax, totals.net, totals.nonTaxable].map(money);
  const rowH = 24;
  return (
    <View style={{ borderLeftWidth: HAIR, borderColor: BLACK }}>
      <TableHeader />
      {Array.from({ length: 8 }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row' }}>
          <Cell w={W[0]!} h={rowH} align="center" bold>{String(i + 1)}</Cell>
          {COLS.slice(1).map((_c, j) => <Cell key={j} w={W[j + 1]!} h={rowH} />)}
        </View>
      ))}
      {([['9', 'Ukupni iznosi sa dodatnih listova DL6'], ['10', 'Ukupan iznos poreza i doprinosa za sve zaposlene']] as const).map(([no, label]) => (
        <View key={no} style={{ flexDirection: 'row' }}>
          <Cell w={W[0]!} h={rowH} align="center" bold>{no}</Cell>
          <Cell w={span(1, 4)} h={rowH} bold>{label}</Cell>
          {sums.map((v, k) => <Cell key={k} w={W[k + 5]!} h={rowH} align="right">{v}</Cell>)}
        </View>
      ))}
    </View>
  );
}

function Liabilities({ d }: { d: Form1002Data }) {
  return (
    <View style={{ marginTop: u(4) }}>
      <Text style={{ ...text(9, true), padding: u(4) }}>Poreska zaduženja poslodavca</Text>
      {d.liabilities.map((l, i) => (
        <View key={i} style={{ flexDirection: 'row', borderTopWidth: HAIR, borderLeftWidth: HAIR, borderColor: BLACK }}>
          <Cell w={u(30)} align="center" bold style={{ borderTopWidth: 0 }}>{i === 0 ? '11' : ''}</Cell>
          <Cell w={u(190)} bold>Unesite ukupne iznose poreza i doprinosa</Cell>
          <View style={{ flexGrow: 1 }}>
            {([['Šifra VP', vpCode10(l.revenueCode)], ['Iznos', money(l.amount)], ['Opština', d.municipality]] as const).map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row' }}>
                <Cell w={u(80)}>{k}</Cell>
                <Cell w="80%" style={{ flexGrow: 1 }}>{v}</Cell>
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function Certification({ d }: { d: Form1002Data }) {
  const smallBox = { width: u(14), height: u(14), borderWidth: HAIR, borderColor: BLACK } as const;
  const dateBlank = (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={smallBox} /><View style={smallBox} /><Text style={text(9)}>/</Text><View style={smallBox} /><View style={smallBox} /><Text style={text(9)}>/20</Text><View style={smallBox} /><View style={smallBox} />
    </View>
  );
  const block = (w: number | undefined, children: React.ReactNode, last = false) => (
    <View style={{ width: w === undefined ? undefined : u(w), flexGrow: w === undefined ? 1 : 0, flexBasis: w === undefined ? 0 : undefined, padding: u(8), borderRightWidth: last ? 0 : HAIR, borderColor: BLACK }}>{children}</View>
  );
  const line = { borderBottomWidth: HAIR, borderColor: BLACK, marginTop: u(12), minHeight: u(14) } as const;
  return (
    <View style={{ marginTop: u(16), flexDirection: 'row', borderWidth: HAIR, borderColor: BLACK }} wrap={false}>
      {block(200, (
        <>
          <Text style={{ ...text(9, true), marginBottom: u(6) }}>18. Ovjera poslodavca</Text>
          <Text style={text(9)}>JIB podnosioca prijave:</Text>
          <View style={{ marginVertical: u(4) }}><Boxes value={d.submitterJib} count={13} w={14} h={14} fs={8} gap={0} /></View>
          <Text style={text(9)}>Ime i prezime ovlaštenog lica:</Text>
          <View style={line}><Text style={text(9)}>{d.rows[0]?.name ?? ''}</Text></View>
          <Text style={{ ...text(9), marginTop: u(10) }}>Potpis ovlaštenog lica:</Text>
          <View style={{ ...line, minHeight: u(20) }} />
        </>
      ))}
      {block(200, (
        <>
          <Text style={{ ...text(9, true), marginBottom: u(6) }}>Ovjera Poreske uprave</Text>
          <Text style={text(9)}>Podaci o prijemu prijave:</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: u(6) }}><Text style={text(9)}>Datum </Text>{dateBlank}</View>
          <Text style={{ ...text(9), marginTop: u(10) }}>Potpis poreskog službenika:</Text>
          <View style={{ ...line, minHeight: u(20) }} />
        </>
      ))}
      {block(undefined, (
        <>
          <Text style={{ ...text(9, true), marginBottom: u(4) }}>Uputstvo:</Text>
          <Text style={text(8)}>U red 9 unijeti ukupne iznose sa dodatnih listova DL6.</Text>
          <Text style={text(8)}>U red 10 unijeti ukupne iznose za sve zaposlene po osnovu vidova isplate V11 (suma redova 1 do 9 po kolonama).</Text>
          <Text style={text(8)}>U red 11 u svaki odjeljak upisati vrstu prihoda, a u donji iznos uplaćenog poreza ili doprinosa na odgovarajuću vrstu prihoda.</Text>
          <Text style={text(8)}>U slučaju da su vršene isplate i po drugim vidovima isplate (V11b, V12, V13 i V14), to treba analitički prikazati u dodatnim listovima DL1b, DL2, DL3 i DL4, a u sveukupne iznose uplaćenih poreza i doprinosa koji se upisuju u red 11 ubrojati i te iznose na odgovarajućim vrstama prihoda.</Text>
        </>
      ))}
      {block(250, (
        <>
          <Text style={{ ...text(9, true), marginBottom: u(4) }}>Izjava:</Text>
          <Text style={text(8)}>Pod moralnom, materijalnom i krivičnom odgovornošću, izjavljujem da su svi uneseni podaci u ovoj prijavi potpuno tačni i vjerodostojni.</Text>
        </>
      ), true)}
    </View>
  );
}

/** Page 1: the form itself. */
export function Form1002Page1({ d }: { d: Form1002Data }) {
  return (
    <Page size="A4" orientation="landscape" style={{ padding: 20, fontFamily: 'DejaVu', color: BLACK }}>
      <View style={{ borderTopWidth: HAIR, borderLeftWidth: HAIR, borderColor: BLACK }}>
        <Header d={d} />
        <Page1Table d={d} />
      </View>
      <Liabilities d={d} />
      <Certification d={d} />
    </Page>
  );
}

/** Page 2: the DL6 annex, "Posebne uplate doprinosa". */
export function Form1002Page2({ d }: { d: Form1002Data }) {
  const cols = [3, 14, 16, 4, 5, 8, 7, 6, 6, 6, 8, 5];
  const sum = cols.reduce((a, b) => a + b, 0);
  const w = cols.map((c) => `${((c / sum) * 100).toFixed(3)}%`);
  const spanW = (from: number, to: number) => `${(cols.slice(from, to + 1).reduce((a, b) => a + b, 0) / sum * 100).toFixed(3)}%`;
  const totals = sumDl6(d.rows);
  const from = parts(d.from);
  const to = parts(d.to);
  const sm = { w: 13, h: 16, fs: 8, gap: 0 } as const;
  const emptyRows = Math.max(0, DL6_ROWS - d.rows.length);
  const hdr = (i: number, label: string, rows = 1, cols_ = 1) => (
    <Cell key={`${i}-${label}`} w={cols_ === 1 ? w[i]! : spanW(i, i + cols_ - 1)} h={rows === 2 ? 44 : 22} align="center" bold fs={8} fill="#f3f4f6">{label}</Cell>
  );
  return (
    <Page size="A4" orientation="landscape" style={{ padding: 20, fontFamily: 'DejaVu', color: BLACK }}>
      <Text style={{ ...text(16, true), textAlign: 'center', marginBottom: u(24) }}>DL6 - Posebne uplate doprinosa</Text>
      <View style={{ borderTopWidth: HAIR, borderLeftWidth: HAIR, borderColor: BLACK }}>
        {/* sheet header */}
        <View style={{ flexDirection: 'row', borderBottomWidth: HAIR, borderRightWidth: HAIR, borderColor: BLACK }}>
          <View style={{ width: u(72), padding: u(4), alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, borderColor: BLACK }}><Image src={RS_EMBLEM_PNG} style={{ width: u(64), height: u(64) }} /></View>
          <View style={{ width: '14%', alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, borderColor: BLACK }}><Text style={{ ...text(9, true), textAlign: 'center' }}>Republika Srpska{'\n'}Ministarstvo finansija{'\n'}Poreska uprava</Text></View>
          <View style={{ width: '12%', alignItems: 'center', justifyContent: 'center', borderRightWidth: HAIR, borderColor: BLACK }}><Text style={{ ...text(9, true), textAlign: 'center' }}>Obrazac 1002{'\n'}<Text style={text(8)}>Mjesečna prijava poreza po odbitku</Text></Text></View>
          <View style={{ flexGrow: 1 }}>
            <View style={{ borderBottomWidth: HAIR, borderColor: BLACK, padding: u(4) }}><Text style={text(9, true)}>DL6 - Posebne uplate doprinosa</Text></View>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ width: '42%', padding: u(4), borderRightWidth: HAIR, borderColor: BLACK }}>
                <Text style={text(8, true)}>JIB poslodavca</Text>
                <Boxes value={d.payerJib} count={13} {...sm} />
                <Text style={{ ...text(8, true), marginTop: u(3) }}>Poreski period</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Boxes value={from.dd} count={2} {...sm} /><Boxes value={from.mm} count={2} {...sm} /><Text style={text(9)}> - </Text>
                  <Boxes value={to.dd} count={2} {...sm} /><Boxes value={to.mm} count={2} {...sm} /><Text style={text(8)}>20</Text><Boxes value={to.yy} count={2} {...sm} />
                </View>
              </View>
              <View style={{ width: '38%', padding: u(4), borderRightWidth: HAIR, borderColor: BLACK }}>
                <Text style={text(8, true)}>Ime i prezime ovlašćenog lica</Text>
                <View style={{ borderBottomWidth: HAIR, borderColor: BLACK, minHeight: u(14), marginBottom: u(6) }}><Text style={text(8)}>{d.rows[0]?.name ?? ''}</Text></View>
                <Text style={text(8, true)}>Potpis ovlašćenog lica</Text>
                <View style={{ borderBottomWidth: HAIR, borderColor: BLACK, minHeight: u(20) }} />
              </View>
              <View style={{ width: '20%', padding: u(4), alignItems: 'center', justifyContent: 'center' }}><Text style={{ ...text(8, true), textAlign: 'center' }}>VI6 - Tip posebne{'\n'}<Text style={text(7)}>uplate doprinosa</Text></Text></View>
            </View>
          </View>
        </View>
        {/* column heads */}
        <View style={{ flexDirection: 'row' }}>
          {hdr(0, 'r.\nbr.', 2)}{hdr(1, 'Ime i prezime', 2)}{hdr(2, 'JMB/JIB', 2)}{hdr(3, 'Opština', 2)}{hdr(4, 'Vrijeme angažovanja u satima', 2)}{hdr(5, 'Osnovica za obračun doprinosa', 2)}
          <View style={{ width: spanW(6, 10) }}>
            <Cell w="100%" h={22} align="center" bold fs={8} fill="#f3f4f6">Iznos doprinosa</Cell>
            <View style={{ flexDirection: 'row' }}>
              {['PIO', 'ZO', 'DZ', 'ZN', 'Ukupno doprinosi'].map((s, i) => <Cell key={s} w={`${(cols[6 + i]! / cols.slice(6, 11).reduce((a, b) => a + b, 0)) * 100}%`} h={22} align="center" bold fs={8} fill="#f3f4f6">{s}</Cell>)}
            </View>
          </View>
          {hdr(11, 'Tip posebne uplate doprinosa', 2)}
        </View>
        <View style={{ flexDirection: 'row' }}>{cols.map((_, i) => <Cell key={i} w={w[i]!} align="center" bold fs={8} fill="#f3f4f6">{String(i + 1)}</Cell>)}</View>
        {/* data rows */}
        {d.rows.map((r, i) => (
          <View key={i} style={{ flexDirection: 'row' }}>
            <Cell w={w[0]!} h={22} align="center" bold fs={8}>{String(i + 1)}</Cell>
            <Cell w={w[1]!} h={22} fs={8}>{r.name}</Cell>
            <Cell w={w[2]!} h={22}><Boxes value={r.jmbg} count={13} w={11} h={14} fs={8} gap={0} /></Cell>
            <Cell w={w[3]!} h={22} align="center" fs={8}>{r.municipality}</Cell>
            <Cell w={w[4]!} h={22} align="center" fs={8}>{String(r.hours)}</Cell>
            {[r.base, r.pio, r.zo, r.dz, r.zn].map((v, k) => <Cell key={k} w={w[5 + k]!} h={22} align="right" fs={8}>{money(v)}</Cell>)}
            <Cell w={w[10]!} h={22} align="right" bold fs={8}>{money(r.total)}</Cell>
            <Cell w={w[11]!} h={22} align="center" bold fs={8}>{r.typeCode}</Cell>
          </View>
        ))}
        {Array.from({ length: emptyRows }, (_, i) => (
          <View key={`e${i}`} style={{ flexDirection: 'row' }}>
            <Cell w={w[0]!} h={22} align="center" bold fs={8}>{String(d.rows.length + i + 1)}</Cell>
            {cols.slice(1).map((_c, j) => <Cell key={j} w={w[j + 1]!} h={22} />)}
          </View>
        ))}
        {/* sum */}
        <View style={{ flexDirection: 'row' }}>
          <Cell w={spanW(0, 3)} h={22} bold fs={7}>Suma iznosa sa DL6 (upisati samo ako lista završava na ovom listu)</Cell>
          <Cell w={w[4]!} h={22} align="center" bold fs={8}>{String(totals.hours)}</Cell>
          {[totals.base, totals.pio, totals.zo, totals.dz, totals.zn, totals.total].map((v, k) => <Cell key={k} w={w[5 + k]!} h={22} align="right" bold fs={8}>{money(v)}</Cell>)}
          <Cell w={w[11]!} h={22} />
        </View>
      </View>
    </Page>
  );
}
