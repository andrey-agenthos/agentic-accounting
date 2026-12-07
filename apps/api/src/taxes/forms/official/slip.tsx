import { Document, Page, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { formatDecimal, type Slip } from '@sp/domain';
import { registerFonts } from './fonts';

/*
 * Payment slip (nalog za uplatu javnih prihoda), the standard BiH payment order, translated from the previous app's
 * `PaymentFbihSlip` (RS wording: "Opština", "Poreski period"). A4 portrait, two slips per page. The labels are the
 * official ones (business 23.6). No QR code: the previous app has none and the bank-app format is not confirmed (Q-FO-04).
 */

const K = 539 / 900; // usable width of the A4 page over the 900 px of the original slip
const s = (px: number): number => Math.round(px * K * 100) / 100;
const BLACK = '#000';
const W = 0.6;
const font = (px: number, bold = false) => ({ fontSize: s(px), fontWeight: bold ? ('bold' as const) : ('normal' as const) });

/** Digit boxes drawn the way the slip prints them: an open comb with a left edge, a right edge on the last box, and a baseline. */
function Digits({ value, count, size = 'sm' }: { value: string; count: number; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? { w: 20, h: 24, fs: 13 } : { w: 26, h: 30, fs: 16 };
  const chars = value.replace(/\s/g, '').split('');
  return (
    <View style={{ flexDirection: 'row' }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ width: s(dim.w), height: s(dim.h), borderLeftWidth: W, borderBottomWidth: W, borderRightWidth: i === count - 1 ? W : 0, borderColor: BLACK, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: s(dim.fs) }}>{chars[i] ?? ''}</Text>
        </View>
      ))}
    </View>
  );
}

function DateBoxes({ iso, label }: { iso: string | null; label?: string }) {
  const [dd, mm, yy] = iso ? [iso.slice(8, 10), iso.slice(5, 7), iso.slice(2, 4)] : ['', '', ''];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {label ? <Text style={{ ...font(12), marginRight: s(4) }}>{label}:</Text> : null}
      <Digits value={dd} count={2} /><Text style={{ ...font(14, true), marginHorizontal: s(2) }}>/</Text>
      <Digits value={mm} count={2} /><Text style={{ ...font(14, true), marginHorizontal: s(2) }}>/</Text>
      <Digits value={yy} count={2} />
    </View>
  );
}

function Underlined({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ marginBottom: s(4) }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
        <Text style={font(13, true)}>{label}</Text>
        <View style={{ flexGrow: 1, borderBottomWidth: W, borderColor: BLACK, marginBottom: s(2) }} />
      </View>
      <Text style={{ ...font(value.length > 42 ? 10 : 12), textDecoration: 'underline', marginTop: s(2) }}>{value}</Text>
    </View>
  );
}

function SlipBlock({ slip }: { slip: Slip }) {
  return (
    <View style={{ borderWidth: W, borderColor: BLACK }} wrap={false}>
      <Text style={{ ...font(20, true), textAlign: 'center', paddingTop: s(12), paddingBottom: s(4) }}>{slip.title}</Text>
      <View style={{ flexDirection: 'row' }}>
        {/* left: payer, purpose, recipient, date, signatures */}
        <View style={{ width: '42%', paddingHorizontal: s(20), paddingBottom: s(16) }}>
          <Underlined label="Uplatio je (ime,adresa i telefon)" value={slip.payer} />
          <View style={{ height: s(12) }} />
          <Underlined label="Svrha doznake:" value={slip.purpose} />
          <View style={{ height: s(20) }} />
          <Underlined label="Primalac/Primatelj:" value={slip.recipient} />
          <View style={{ height: s(24) }} />
          <Text style={font(13, true)}>Mjesto i</Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: s(2) }}>
            <Text style={font(13, true)}>datum uplate:</Text>
            <View style={{ flexGrow: 1, borderBottomWidth: W, borderColor: BLACK, marginBottom: s(2), marginHorizontal: s(3) }} />
            <DateBoxes iso={slip.paymentDate} />
          </View>
          <View style={{ marginTop: s(48), borderTopWidth: W, borderColor: BLACK, paddingTop: s(6) }}><Text style={font(13, true)}>Potpis i pečat nalogodavca</Text></View>
          <View style={{ alignItems: 'flex-end', marginTop: s(14), marginRight: s(14) }}>
            <View style={{ width: s(110), height: s(55), borderWidth: W * 2, borderColor: BLACK, alignItems: 'center', justifyContent: 'center' }}><Text style={{ ...font(15, true), textAlign: 'center' }}>Pečat{'\n'}Banke</Text></View>
          </View>
          <View style={{ marginTop: s(14), borderTopWidth: W, borderColor: BLACK, paddingTop: s(6) }}><Text style={font(10, true)}>Potpis ovlašćenog lica:</Text></View>
        </View>

        {/* right: accounts, amount, public revenue block */}
        <View style={{ width: '58%', paddingHorizontal: s(16), paddingBottom: s(16) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: s(8) }}>
            <Text style={{ ...font(12), width: s(75) }}>Račun{'\n'}pošiljaoca/{'\n'}pošiljatelja</Text>
            <Digits value="" count={16} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: s(12) }}>
            <Text style={{ ...font(12), width: s(75) }}>Račun{'\n'}primaoca/{'\n'}primatelja</Text>
            <Digits value={slip.recipientAccount} count={16} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginBottom: s(12) }}>
            <Text style={{ ...font(16, true), marginRight: s(10) }}>KM</Text>
            <View style={{ flexGrow: 1, alignItems: 'center', borderBottomWidth: W, borderColor: BLACK }}><Text style={font(24, true)}>{formatDecimal(slip.amount)}</Text></View>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: s(8) }}>
              <View style={{ width: s(22), height: s(22), borderWidth: W * 2, borderColor: BLACK, marginRight: s(5) }} /><Text style={font(13, true)}>HITNO</Text>
            </View>
          </View>
          <View style={{ marginTop: s(24), borderWidth: W, borderColor: BLACK, padding: s(8) }}>
            <Text style={{ ...font(13), fontStyle: 'italic', textAlign: 'center', marginBottom: s(8) }}>samo za uplate javnih prihoda</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: s(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), width: s(80) }}>Identifikacioni{'\n'}broj</Text><Digits value={slip.payerId} count={13} /></View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), textAlign: 'right', marginRight: s(4) }}>Vrsta uplate</Text>
                <View style={{ width: s(24), height: s(28), borderLeftWidth: W, borderRightWidth: W, borderBottomWidth: W, borderColor: BLACK }} /></View>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: s(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), width: s(80) }}>Vrsta prihoda</Text><Digits value={slip.revenueCode} count={6} size="md" /></View>
              <View>
                <Text style={{ ...font(12), fontStyle: 'italic', textAlign: 'center', marginBottom: s(3) }}>Poreski period</Text>
                <DateBoxes iso={slip.periodFrom} label="Od" />
                <View style={{ height: s(3) }} />
                <DateBoxes iso={slip.periodTo} label="Do" />
              </View>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: s(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), width: s(80) }}>Opština</Text><Digits value={slip.municipality} count={3} size="md" /></View>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), marginRight: s(6) }}>Budžetska{'\n'}organizacija</Text><Digits value={slip.budgetOrg} count={7} /></View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ ...font(12), width: s(80) }}>Poziv{'\n'}na broj</Text><Digits value={slip.reference} count={10} size="md" /></View>
          </View>
        </View>
      </View>
    </View>
  );
}

/** One PDF with all slips, two to a page. */
export async function renderSlipsPdf(slips: readonly Slip[]): Promise<Buffer> {
  registerFonts();
  const pages: Slip[][] = [];
  for (let i = 0; i < slips.length; i += 2) pages.push(slips.slice(i, i + 2));
  return renderToBuffer(
    <Document title="Uplatnice" author="SP">
      {pages.map((group, i) => (
        <Page key={i} size="A4" style={{ padding: 28, fontFamily: 'DejaVu', color: BLACK }}>
          {group.map((slip, k) => <View key={k} style={{ marginBottom: s(24) }}><SlipBlock slip={slip} /></View>)}
        </Page>
      ))}
    </Document>,
  );
}
