import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { DEV_FIRM_ID, schema, sql, type Database, type Tx } from '@sp/db';
import { addMoney, compareMoney, formatMoneyParts, mulMoney, nameKey } from '@sp/domain';
import { createApp } from '../app';
import { loadEnv } from '../env';
import { DATABASE } from '../platform/tokens';
import { MATCHING_ENGINE, STORAGE, type MatchingEngine, type ParsedLine, type ParsedStatement, type Storage } from '../statements/ports';
import { StatementProcessor } from '../statements/processing/statement-processor';
import { IncomeBookService } from '../income-book/service/income-book.service';
import { ReviewService } from '../matching/review.service';
import { ObligationsService } from '../obligations/obligations.service';
import type { Suggestion } from '@sp/domain';

/**
 * Demo bank statements for the dev firm (owner@demo.ba): for every SP, one statement per month for the last three full
 * months, on a domestic BAM account and, when the SP has open foreign invoices, on an EUR account. Incoming lines pay
 * real open invoices (exact amount with the invoice number, a partial payment, a name-only payment), plus an unknown
 * payer; outgoing lines are contributions, tax, phone, power, fuel, rent and the bank fee. Every statement goes through
 * the real import and matching engine (the parser step is skipped), with a rendered PDF in storage.
 * Recurring suppliers (phone, power, fuel, rent) get the SP rule an accountant would have taught after the first month,
 * so they match by themselves; tax payments, unknown payers and name-only payments stay in review for the demo.
 * Before that, each SP gets a filled profile (JIB, activity, city) and every recorded invoice payment gets its income book
 * entry through the same seam "add to book" uses, so the overview's income, limit bar and dashboards have data.
 * Finally, for the last month: the review queue of the first READY_COUNT SPs is worked through as an accountant would
 * (suggestions accepted, unknown inflows as income without an invoice, tax payments as expenses), their contact data is
 * filled (with the address, municipality code and public-revenue account the payment slips need), and the month's obligations are generated for every SP, so the overview shows READY_COUNT SPs "Spremno" for the
 * obligations email and the rest "Za pregled". Contact addresses are on example.com, never a real mailbox.
 * Idempotent: an SP and currency that already has demo statements is skipped; rules are inserted once.
 */
process.env.PARSER_DRIVER = 'fake';
process.env.STATEMENT_WORKER = 'off';
const env = loadEnv();
const app = await createApp(env);
await app.init();
const db = app.get<Database>(DATABASE, { strict: false });
const storage = app.get<Storage>(STORAGE, { strict: false });
const engine = app.get<MatchingEngine>(MATCHING_ENGINE, { strict: false });
const incomeBook = app.get(IncomeBookService, { strict: false });
const review = app.get(ReviewService, { strict: false });
const obligations = app.get(ObligationsService, { strict: false });
const processor = app.get(StatementProcessor, { strict: false }) as unknown as {
  importResult(u: { id: string; firmId: string; spId: string; providerJobId: string | null; startedAt: Date }, parsed: ParsedStatement[]): Promise<boolean>;
};

type OpenInvoice = { id: string; number: string; customer: string; currency: string; open: string; issueDate: string; dueDate: string };
type Sp = { id: string; name: string; idx: number };

const today = new Date();
const months = [3, 2, 1].map((back) => {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { y, m, from: `${y}-${mm}-01`, to: `${y}-${mm}-${last}`, last, mm };
});

const OUTFLOWS: { who: string; text: string; base: number; day: number; account?: string }[] = [
  { who: 'Poreska uprava Republike Srpske', text: 'Doprinosi za PIO, zdravstvo, nezaposlenost i dječiju zaštitu', base: 702.4, day: 14, account: '5620990000056789' },
  { who: 'Poreska uprava Republike Srpske', text: 'Akontacija poreza na dohodak', base: 118.0, day: 14, account: '5620990000056789' },
  { who: 'Mtel a.d. Banja Luka', text: 'Račun za mobilni telefon i internet', base: 59.9, day: 8 },
  { who: 'Elektrokrajina a.d. Banja Luka', text: 'Račun za električnu energiju', base: 84.3, day: 11 },
  { who: 'Nestro Petrol a.d.', text: 'Gorivo – kartično plaćanje', base: 120.5, day: 19 },
  { who: 'Kuća Nekretnine d.o.o.', text: 'Zakup poslovnog prostora', base: 450.0, day: 3 },
];
const UNKNOWN = ['Uplata po ugovoru', 'Avansna uplata', 'Uplata za usluge'];
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const clampDay = (y: number, m: number, day: number, last: number) => `${y}-${String(m).padStart(2, '0')}-${String(Math.min(Math.max(day, 1), last)).padStart(2, '0')}`;

const sps = await db.runCrossFirm('demo statements: list SPs', async (tx) =>
  (await tx.execute(sql`SELECT id, name FROM sp WHERE firm_id = ${DEV_FIRM_ID} ORDER BY id`)).rows as { id: string; name: string }[]);

async function main(): Promise<void> {
let made = 0;
for (const [idx, row] of sps.entries()) {
  const sp: Sp = { ...row, idx };
  const domestic = `5550${String(100 + idx).padStart(3, '0')}${String(1_000_000 + idx * 7_919).slice(-7)}${String(10 + idx).slice(-2)}`;
  const eurAccount = `5550${String(300 + idx).padStart(3, '0')}${String(2_000_000 + idx * 4_271).slice(-7)}${String(40 + idx).slice(-2)}`;
  const eurIban = `BA39${eurAccount}`;
  let balance = { BAM: (3_000 + ((idx * 1_337) % 9_000)).toFixed(2), EUR: (1_200 + ((idx * 977) % 4_000)).toFixed(2) } as Record<'BAM' | 'EUR', string>;
  const used = new Set<string>();
  await scoped((tx) => fillProfile(tx, sp));
  const booked = await scoped((tx) => bookPayments(tx, sp.id));
  await scoped((tx) => teachRules(tx, sp.id));

  for (const [mi, month] of months.entries()) {
    const open = await scoped((tx) => openInvoices(tx, sp.id, month.to));
    for (const currency of ['BAM', 'EUR'] as const) {
      // Unbooked statements leave their invoices open, so a second run would pay them twice: an SP and currency that
      // already has demo statements is left alone, as is any month that already has a statement (an upload of its own).
      const exists = await scoped(async (tx) => (await tx.execute(sql`SELECT 1 FROM statement s JOIN statement_upload u ON u.id = s.upload_id
        WHERE s.sp_id = ${sp.id} AND s.currency = ${currency} AND s.status <> 'DELETED'
          AND (u.provider_job_id = 'demo-seed' OR (s.period_from <= ${month.to}::date AND s.period_to >= ${month.from}::date)) LIMIT 1`)).rows.length > 0);
      const candidates = open.filter((i) => i.currency === currency && !used.has(i.id));
      if (exists || (currency === 'EUR' && candidates.length === 0)) continue;

      const lines: ParsedLine[] = [];
      const push = (day: number, amount: string, description: string, counterparty: string, reference: string | null, extra: Partial<ParsedLine> = {}) =>
        lines.push({ posted_at: clampDay(month.y, month.m, day, month.last), amount, description, counterparty_name: counterparty, counterparty_account: null, reference, bank_reference: null, ...extra });

      // Pay about two thirds of what was open by month end; the rest stays open (and some of it overdue) for the demo.
      const pay = candidates.filter((_, k) => (k + idx + mi) % 3 !== 2).slice(0, currency === 'BAM' ? 7 : 3);
      for (const [k, inv] of pay.entries()) {
        used.add(inv.id);
        const issued = new Date(`${inv.issueDate}T00:00:00Z`);
        const day = issued >= new Date(`${month.from}T00:00:00Z`) ? Math.min(issued.getUTCDate() + 4 + (k % 6), month.last) : 2 + ((k * 5 + idx) % (month.last - 2));
        const style = (k + idx + mi) % 6;
        if (style === 4) {
          // Partial payment, by number.
          push(day, mulMoney(inv.open, '0.5'), `Djelimična uplata po fakturi ${inv.number}`, inv.customer, inv.number);
        } else if (style === 5) {
          // Name only, no number: the engine proposes, the accountant confirms.
          push(day, inv.open, 'Uplata za usluge', inv.customer, null);
        } else {
          push(day, inv.open, `Uplata po fakturi br. ${inv.number}`, inv.customer, inv.number);
        }
      }
      if (currency === 'BAM') {
        push(6 + ((idx + mi) % 15), (400 + ((idx * 211 + mi * 97) % 2_600)).toFixed(2), UNKNOWN[(idx + mi) % UNKNOWN.length]!, ['Mikroelektronika d.o.o.', 'NEPOZNATI PLATILAC', 'Agro Semberija d.o.o.'][(idx + mi) % 3]!, null);
        for (const [k, o] of OUTFLOWS.entries()) {
          if (k === 5 && idx % 3 !== 0) continue; // not every SP rents an office
          const factor = 1 + (((idx * 13 + mi * 7 + k * 3) % 21) - 10) / 100;
          const amount = k < 2 || k === 5 ? o.base.toFixed(2) : (o.base * factor).toFixed(2);
          push(o.day, `-${amount}`, o.text, o.who, k < 2 ? `${month.mm}${month.y}${String(idx + 1).padStart(4, '0')}` : null, o.account ? { counterparty_account: o.account } : {});
        }
        push(month.last, '-6.00', 'Naknada za vođenje računa', 'Nova banka a.d. Banja Luka', null, { fee: '6.00' });
      } else {
        push(month.last, '-4.50', 'Naknada za priliv iz inostranstva', 'Nova banka a.d. Banja Luka', null, { fee: '4.50' });
      }
      if (lines.length === 0) continue;
      lines.sort((a, b) => a.posted_at.localeCompare(b.posted_at));

      const opening = balance[currency];
      let run = opening, totalIn = '0.00', totalOut = '0.00';
      for (const [i, l] of lines.entries()) {
        run = addMoney(run, l.amount);
        l.balance_after = run;
        l.bank_reference = `NB${month.y}${month.mm}${String(idx + 1).padStart(2, '0')}${currency[0]}${String(i + 1).padStart(3, '0')}`;
        if (l.amount.startsWith('-')) totalOut = addMoney(totalOut, l.amount.slice(1));
        else totalIn = addMoney(totalIn, l.amount);
      }
      balance[currency] = run;
      const parsed: ParsedStatement = {
        bank_name: 'Nova banka a.d. Banja Luka', account_number: currency === 'BAM' ? domestic : eurAccount, iban: currency === 'EUR' ? eurIban : null,
        statement_number: `${mi + 9 + (currency === 'EUR' ? 100 : 0)}/${month.y}`, period_from: month.from, period_to: month.to, currency,
        opening_balance: opening, closing_balance: run, total_in: totalIn, total_out: totalOut, warnings: [], lines,
      };

      const fileName = `Izvod_${currency === 'BAM' ? domestic : eurAccount}_${month.y}-${month.mm}.pdf`;
      const bytes = await renderStatementPdf(sp.name, parsed);
      const uploadId = crypto.randomUUID();
      const storageKey = `${DEV_FIRM_ID}/${sp.id}/statements/${month.y}-${month.mm}/${uploadId}.pdf`;
      await storage.put(storageKey, bytes);
      await scoped((tx) => tx.execute(sql`INSERT INTO statement_upload (id, firm_id, sp_id, file_name, storage_key, size_bytes, sha256, status, provider_job_id, attempts, queued_at, started_at)
        VALUES (${uploadId}, ${DEV_FIRM_ID}, ${sp.id}, ${fileName}, ${storageKey}, ${bytes.length}, ${createHash('sha256').update(bytes).digest('hex')}, 'PROCESSING', 'demo-seed', 1, now(), now())`));
      await processor.importResult({ id: uploadId, firmId: DEV_FIRM_ID, spId: sp.id, providerJobId: 'demo-seed', startedAt: new Date() }, [parsed]);
      made++;
    }
  }
  const summary = await scoped((tx) => engine.match({ tx, firmId: DEV_FIRM_ID, spId: sp.id }, { spPending: true }));
  const decided = idx < READY_COUNT ? await scoped((tx) => makeReady(tx, sp)) : 0;
  console.log(`${sp.name}: done (income entries +${booked}, rematched ${summary.processed}, auto ${summary.auto}, decided ${decided})`);
}

const month = months[months.length - 1]!;
const period = `${month.y}-${month.mm}`;
const generated = await scoped((tx) => obligations.generate(tx, { firmId: DEV_FIRM_ID, actorId: null }, period, sps.map((s) => s.id)));
console.log(`Obligations ${period}: ${generated.created} created, ${generated.updated} updated`);

await app.close();
console.log(`Imported ${made} demo statements.`);
}

/** How many SPs (in id order) end up ready to send; the rest keep open review items. */
const READY_COUNT = 20;
const slug = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'dj').replace(/Đ/g, 'Dj').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Works through the SP's review queue with the accountant's own decisions (business 12.5) and fills what the obligations
 * email needs: a contact address, JMBG and municipality (data for the tax figures), and a monthly service fee.
 */
async function makeReady(tx: Tx, sp: Sp): Promise<number> {
  const [acc] = (await tx.execute(sql`SELECT id, email, name FROM "user" WHERE email = 'racunovodja@demo.ba'`)).rows as { id: string; email: string; name: string }[];
  if (!acc) throw new Error('dev accountant missing: run db:seed:dev first');
  const jmbg = `${String(101 + (sp.idx % 27)).padStart(2, '0').slice(-2)}0${String(1 + (sp.idx % 12)).padStart(2, '0')}98${String(1_000_000 + sp.idx * 3_761).slice(-6)}`.slice(0, 13).padEnd(13, '0');
  await tx.execute(sql`UPDATE sp SET
      contact_email = coalesce(nullif(contact_email, ''), ${`${slug(sp.name)}@example.com`}),
      jmbg = coalesce(jmbg, ${jmbg}), address = coalesce(address, ${`${STREETS[sp.idx % STREETS.length]!} ${3 + ((sp.idx * 7) % 60)}`}),
      phone = coalesce(phone, ${`051 ${String(200_000 + sp.idx * 4_217).slice(-6).replace(/(\d{3})(\d{3})/, '$1-$2')}`}),
      -- Slips need a municipality code: an SP without a picked municipality is seated in Banja Luka, from the reference table.
      city = CASE WHEN municipality_id IS NOT NULL THEN city ELSE 'Banja Luka' END,
      municipality_id = coalesce(municipality_id, (SELECT m.id FROM municipality m WHERE m.name = 'Banja Luka' AND m.deleted_at IS NULL)),
      municipality = CASE WHEN municipality_id IS NOT NULL THEN municipality
        ELSE (SELECT m.code || ' ' || m.name FROM municipality m WHERE m.name = 'Banja Luka' AND m.deleted_at IS NULL) END,
      monthly_fee = coalesce(monthly_fee, ${(60 + (sp.idx % 5) * 10).toFixed(2)}::numeric), updated_at = now()
    WHERE id = ${sp.id}`);
  // Public-revenue account for the slips (business 2.6.1): Nova banka, where the demo statements come from.
  await tx.insert(schema.spSettings).values({ firmId: DEV_FIRM_ID, spId: sp.id, treasuryAccount: '555-000-08053684-17' })
    .onConflictDoNothing();
  await tx.execute(sql`UPDATE sp_settings SET treasury_account = '555-000-08053684-17' WHERE sp_id = ${sp.id} AND coalesce(treasury_account, '') = ''`);
  const ctx = {
    tx, firmId: DEV_FIRM_ID, role: 'ACCOUNTANT', actor: { type: 'member', id: acc.id }, spId: sp.id, user: acc,
    requestId: 'seed:demo-ready', afterCommit: () => undefined,
  } as unknown as Parameters<ReviewService['decide']>[0];
  const r = await tx.execute(sql`SELECT l.id, l.version, l.resolution, l.direction, l.suggestions FROM statement_line l JOIN statement s ON s.id = l.statement_id
    WHERE l.sp_id = ${sp.id} AND s.status <> 'DELETED' AND l.resolution IN ('REVIEW','REVIEW_NO_SUGGESTION') ORDER BY l.posted_at, l.id`);
  let n = 0;
  for (const l of r.rows as { id: string; version: number; resolution: string; direction: 'IN' | 'OUT'; suggestions: Suggestion[] }[]) {
    if (l.resolution === 'REVIEW' && l.suggestions.length > 0) {
      await review.decide(ctx, sp.id, l.id, { action: 'ACCEPT', expected_version: l.version, remember: false, suggestion_index: 0 });
    } else {
      await review.decide(ctx, sp.id, l.id, { action: 'CHOOSE', expected_version: l.version, remember: false, class: l.direction === 'IN' ? 'INCOME_NO_INVOICE' : 'EXPENSE' });
    }
    n++;
  }
  return n;
}

/** Plausible KD RS activity codes for the dev SP names; anything unknown gets a generic service code. */
const ACTIVITY: Record<string, string> = {
  'Stolarija Jovanović': '16.23', 'Pixel Atelje': '74.10', 'Krajina Prevoz': '49.41', 'Kafe Bastion': '56.30', 'Una Soft': '62.01',
  'Frizerski salon Lana': '96.02', 'Vodoinstalater Pero': '43.22', 'Foto Studio Sunce': '74.20', 'AutoServis Mačak': '45.20',
  'Prevodilac Bojana': '74.30', 'Pekara Zlatni klas': '10.71', 'Web razvoj Vuković': '62.01', 'Cvjećara Ruža': '47.76',
  'Fizioterapija Vita': '86.90', 'Bager usluge Tadić': '43.12', 'Knjigovodstvo Plus': '69.20', 'Maslinova grana': '56.10',
  'Trener Fit': '93.13', 'Zidar Milan': '43.99', 'Slikar Boško': '90.03', 'Vrtlarstvo Zelenić': '81.30', 'Taxi Ćevap': '49.32',
  'Edukator Mina': '85.59', 'Stakloresac Branko': '43.34',
};
const STREETS = ['Kralja Petra I Karađorđevića', 'Bulevar cara Dušana', 'Jovana Dučića', 'Vidovdanska', 'Gundulićeva', 'Svetog Save'];
const CITIES = ['Banja Luka', 'Bijeljina', 'Prijedor', 'Doboj', 'Trebinje', 'Gradiška', 'Laktaši', 'Istočno Sarajevo'];

/** Only empty fields are filled, so anything typed in the app is kept. */
async function fillProfile(tx: Tx, sp: Sp): Promise<void> {
  const type = sp.idx % 6 === 4 ? 'SUPPLEMENTARY' : sp.idx % 6 === 5 ? 'ADDITIONAL' : 'PRIMARY';
  const jib = `45${String(1_000_000_000 + sp.idx * 37_123_457).slice(-10)}${sp.idx % 10}`;
  const registered = `${2016 + (sp.idx % 9)}-${String(1 + (sp.idx % 12)).padStart(2, '0')}-${String(1 + ((sp.idx * 7) % 27)).padStart(2, '0')}`;
  await tx.execute(sql`UPDATE sp SET
      activity_type = coalesce(activity_type, ${type}), activity_code = coalesce(activity_code, ${ACTIVITY[sp.name] ?? '74.90'}),
      jib = coalesce(jib, ${jib}), city = coalesce(city, ${CITIES[sp.idx % CITIES.length]!}), registration_date = coalesce(registration_date, ${registered}::date),
      updated_at = now()
    WHERE id = ${sp.id}`);
}

/** One income book entry per recorded payment, oldest first so entry numbers follow the dates. Returns how many were added. */
async function bookPayments(tx: Tx, spId: string): Promise<number> {
  const r = await tx.execute(sql`SELECT p.id FROM invoice_payment p
    WHERE p.sp_id = ${spId} AND NOT EXISTS (SELECT 1 FROM income_entry e WHERE e.invoice_payment_id = p.id AND e.status = 'ACTIVE')
    ORDER BY p.paid_on, p.id`);
  let added = 0;
  const ctx = { tx, firmId: DEV_FIRM_ID, actor: { type: 'system', id: null }, requestId: 'seed:demo-income' } as unknown as Parameters<IncomeBookService['createFromPayment']>[0];
  for (const { id } of r.rows as { id: string }[]) if (await incomeBook.createFromPayment(ctx, spId, id, { optional: true })) added++;
  return added;
}

const TAUGHT = ['Mtel a.d. Banja Luka', 'Elektrokrajina a.d. Banja Luka', 'Nestro Petrol a.d.', 'Kuća Nekretnine d.o.o.'];
async function teachRules(tx: Tx, spId: string): Promise<void> {
  await tx.insert(schema.matchRule).values(TAUGHT.map((who) => ({
    firmId: DEV_FIRM_ID, spId, direction: 'OUT', keyType: 'NAME_KEY', key: nameKey(who), outcomeClass: 'EXPENSE',
    status: 'TRUSTED', confirmations: 3, createdByActorType: 'member',
  }))).onConflictDoNothing();
}

function scoped<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.runInScope({ firmId: DEV_FIRM_ID, actor: { type: 'system', id: null } }, fn);
}

async function openInvoices(tx: Tx, spId: string, until: string): Promise<OpenInvoice[]> {
  const r = await tx.execute(sql`SELECT i.id, i.number, c.name AS customer, trim(i.currency) AS currency, (i.total - i.paid_amount)::text AS open,
      i.issue_date::text AS "issueDate", i.due_date::text AS "dueDate"
    FROM invoice i JOIN customer c ON c.id = i.customer_id
    WHERE i.sp_id = ${spId} AND i.type = 'INVOICE' AND i.status IN ('ISSUED','SENT','PARTIALLY_PAID') AND i.number IS NOT NULL
      AND i.issue_date <= ${until}::date AND i.total > i.paid_amount
    ORDER BY i.issue_date, i.number`);
  return (r.rows as OpenInvoice[]).filter((i) => compareMoney(i.open, '0.00') > 0);
}

/* PDF */

const require = createRequire(import.meta.url);
Font.register({
  family: 'DejaVu',
  fonts: [
    { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf') },
    { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'), fontWeight: 'bold' },
  ],
});
Font.registerHyphenationCallback((w) => [w]);
const st = StyleSheet.create({
  page: { padding: 32, fontFamily: 'DejaVu', fontSize: 8, color: '#111' },
  head: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  bank: { fontSize: 12, fontWeight: 'bold', color: '#0b4a8b' },
  title: { fontSize: 13, fontWeight: 'bold', textAlign: 'right' },
  box: { flexDirection: 'row', borderWidth: 0.5, borderColor: '#999', padding: 6, marginBottom: 10 },
  half: { width: '50%' },
  label: { color: '#555' },
  row: { flexDirection: 'row', borderBottomWidth: 0.3, borderBottomColor: '#bbb', paddingVertical: 3 },
  th: { flexDirection: 'row', backgroundColor: '#e8eef6', paddingVertical: 4, fontWeight: 'bold' },
  totals: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10, gap: 18 },
  foot: { position: 'absolute', bottom: 20, left: 32, right: 32, fontSize: 6.5, color: '#777', textAlign: 'center' },
});
const C = { date: '9%', party: '25%', text: '32%', ref: '12%', out: '11%', in: '11%' } as const;
const money = (v: string) => formatMoneyParts(v).number;

async function renderStatementPdf(spName: string, p: ParsedStatement): Promise<Uint8Array> {
  const d = (s: string) => s.split('-').reverse().join('.') + '.';
  const doc = (
    <Document title={`Izvod ${p.statement_number}`}>
      <Page size="A4" style={st.page}>
        <View style={st.head}>
          <View><Text style={st.bank}>{p.bank_name}</Text><Text>Kralja Alfonsa XIII 37a, 78000 Banja Luka</Text><Text>SWIFT: NOBIBA22</Text></View>
          <View><Text style={st.title}>IZVOD BR. {p.statement_number}</Text><Text style={{ textAlign: 'right' }}>za period {d(p.period_from)} – {d(p.period_to)}</Text></View>
        </View>
        <View style={st.box}>
          <View style={st.half}><Text style={st.label}>Vlasnik računa</Text><Text style={{ fontWeight: 'bold' }}>{spName}</Text></View>
          <View style={st.half}>
            <Text style={st.label}>Broj računa{p.iban ? ' / IBAN' : ''}</Text><Text style={{ fontWeight: 'bold' }}>{p.iban ?? p.account_number}</Text>
            <Text style={st.label}>Valuta: {p.currency}</Text>
          </View>
        </View>
        <View style={st.th}>
          <Text style={{ width: C.date }}>Datum</Text><Text style={{ width: C.party }}>Nalogodavac / primalac</Text><Text style={{ width: C.text }}>Svrha</Text>
          <Text style={{ width: C.ref }}>Poziv na broj</Text><Text style={{ width: C.out, textAlign: 'right' }}>Duguje</Text><Text style={{ width: C.in, textAlign: 'right' }}>Potražuje</Text>
        </View>
        {p.lines.map((l, i) => (
          <View key={i} style={st.row} wrap={false}>
            <Text style={{ width: C.date }}>{d(l.posted_at)}</Text><Text style={{ width: C.party }}>{l.counterparty_name}</Text><Text style={{ width: C.text }}>{l.description}</Text>
            <Text style={{ width: C.ref }}>{l.reference ?? ''}</Text>
            <Text style={{ width: C.out, textAlign: 'right' }}>{l.amount.startsWith('-') ? money(l.amount.slice(1)) : ''}</Text>
            <Text style={{ width: C.in, textAlign: 'right' }}>{l.amount.startsWith('-') ? '' : money(l.amount)}</Text>
          </View>
        ))}
        <View style={st.totals}>
          <Text>Početno stanje: <Text style={{ fontWeight: 'bold' }}>{money(p.opening_balance)}</Text></Text>
          <Text>Ukupno duguje: <Text style={{ fontWeight: 'bold' }}>{money(p.total_out)}</Text></Text>
          <Text>Ukupno potražuje: <Text style={{ fontWeight: 'bold' }}>{money(p.total_in)}</Text></Text>
          <Text>Novo stanje: <Text style={{ fontWeight: 'bold' }}>{money(p.closing_balance)} {p.currency}</Text></Text>
        </View>
        <Text style={st.foot} fixed>Izvod je izrađen elektronski i važi bez pečata i potpisa. Primjer za demonstraciju.</Text>
      </Page>
    </Document>
  );
  return new Uint8Array(await renderToBuffer(doc));
}

await main();
