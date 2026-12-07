import { addMoney, money, mulMoney } from '@sp/domain';
import { addDays, rng, TODAY } from './rng';

export type Sp = {
  id: string;
  name: string;
  owner: string;
  jib: string;
  activity: string;
  activity_type: 'MAIN' | 'SUPPLEMENTARY' | 'ADDITIONAL';
};

const SP_SEED: [string, string, string][] = [
  ['Stolarija Jovanović', 'Marko Jovanović', '31.09 Proizvodnja ostalog namještaja'],
  ['Pixel Atelje', 'Jelena Radić', '74.10 Specijalizirane dizajnerske djelatnosti'],
  ['Krajina Prevoz', 'Dragan Savić', '49.41 Cestovni prijevoz robe'],
  ['Kafe Bastion', 'Milica Kovačević', '56.30 Djelatnosti pripreme i usluživanja pića'],
  ['Una Soft', 'Nikola Petrović', '62.01 Računarsko programiranje'],
  ['Frizerski salon Lana', 'Lana Babić', '96.02 Frizerski saloni'],
  ['Vodoinstalater Pero', 'Petar Mitrović', '43.22 Postavljanje vodovodnih instalacija'],
  ['Foto Studio Sunce', 'Ana Todorović', '74.20 Fotografske djelatnosti'],
  ['AutoServis Mačak', 'Zoran Mačak', '45.20 Održavanje i popravak motornih vozila'],
  ['Prevodilac Bojana', 'Bojana Simić', '74.30 Prevođenje i usluge tumača'],
  ['Pekara Zlatni klas', 'Goran Ilić', '10.71 Proizvodnja svježeg peciva'],
  ['Web razvoj Vuković', 'Stefan Vuković', '62.02 Savjetovanje u vezi s računarima'],
  ['Cvjećara Ruža', 'Mirjana Đurić', '47.76 Trgovina na malo cvijećem'],
  ['Fizioterapija Vita', 'Dejan Lukić', '86.90 Ostale djelatnosti zdravstvene zaštite'],
  ['Bager usluge Tadić', 'Siniša Tadić', '43.12 Priprema gradilišta'],
  ['Knjigovodstvo Plus', 'Sanja Aćimović', '69.20 Računovodstvene djelatnosti'],
  ['Maslinova grana', 'Ivana Kos', '47.11 Trgovina na malo u nespecijaliziranim prodavnicama'],
  ['Trener Fit', 'Darko Rakić', '93.13 Djelatnosti fitnes klubova'],
  ['Zidar Milan', 'Milan Gajić', '43.39 Ostali završni radovi'],
  ['Slikar Boško', 'Boško Ninković', '90.03 Umjetničko stvaralaštvo'],
  ['Vrtlarstvo Zelenić', 'Tamara Zelenić', '81.30 Uređenje i održavanje pejzaža'],
  ['Taxi Ćevap', 'Rade Ćosić', '49.32 Taksi prijevoz'],
  ['Edukator Mina', 'Mina Perić', '85.59 Ostalo obrazovanje'],
  ['Stakloresac Branko', 'Branko Vasić', '23.12 Oblikovanje i obrada ravnog stakla'],
];

/**
 * Dev SP ids are shared with the API's dev seed (apps/api src/cli/seed-dev.ts), so screens that already talk to
 * the API find the SP that the still-mocked screens show.
 */
export const devSpId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const spNumber = (spId: string) => Number.parseInt(spId.slice(-4), 10) || 1;

const rand = rng(7);
export const SPS: Sp[] = SP_SEED.map(([name, owner, activity], i) => ({
  id: devSpId(i + 1),
  name,
  owner,
  activity,
  activity_type: i % 9 === 4 ? 'SUPPLEMENTARY' : i % 11 === 7 ? 'ADDITIONAL' : 'MAIN',
  jib: String(4400000000000 + rand.int(10000000, 99999999) * 10 + (i % 10)).slice(0, 13),
}));
export const spById = (id: string) => SPS.find((s) => s.id === id) ?? SPS[0]!;

/* ---------------- customers ---------------- */
export type Customer = {
  id: string;
  name: string;
  jib: string;
  country: string;
  city: string;
  email: string;
  currency: string;
  invoices_count: number;
  open_amount: string;
  last_invoice_at: string;
  kind: 'DOMESTIC' | 'FOREIGN';
};

const DOMESTIC = [
  ['Drina Trade d.o.o.', 'Zvornik'], ['Vrbas Inženjering d.o.o.', 'Banja Luka'], ['Krajina Grafika d.o.o.', 'Banja Luka'],
  ['Sava Logistika d.o.o.', 'Brčko'], ['Una Soft d.o.o.', 'Prijedor'], ['Planinka Hotel d.o.o.', 'Jahorina'],
  ['Zelenkapa d.o.o.', 'Doboj'], ['Semberija Agro d.o.o.', 'Bijeljina'], ['Bosna Print d.o.o.', 'Doboj'],
  ['Mlinar Pekara d.o.o.', 'Trebinje'], ['Elektro Vrelo d.o.o.', 'Gradiška'], ['Romanija Les d.o.o.', 'Pale'],
  ['Kozara Turs d.o.o.', 'Prijedor'], ['Majevica Gradnja d.o.o.', 'Lopare'], ['Tvrđava Medija d.o.o.', 'Banja Luka'],
  ['Hercegovina Vino d.o.o.', 'Trebinje'], ['Ambasador Konsalting d.o.o.', 'Banja Luka'], ['Novi Dom d.o.o.', 'Bijeljina'],
] as const;
const FOREIGN = [
  ['Globus Export GmbH', 'DE', 'Frankfurt', 'EUR'], ['Nordic Pixel AB', 'SE', 'Malmö', 'EUR'], ['Alpine Parts GmbH', 'AT', 'Graz', 'EUR'],
  ['Adriatic Freight d.o.o.', 'HR', 'Zagreb', 'EUR'], ['Brightside Media Ltd', 'GB', 'Leeds', 'USD'], ['Lakeview Studio LLC', 'US', 'Denver', 'USD'],
] as const;

const customerCache = new Map<string, Customer[]>();
export function customersOf(spId: string): Customer[] {
  const cached = customerCache.get(spId);
  if (cached) return cached;
  const r = rng(spNumber(spId) * 131 + 7);
  const count = r.int(14, 26);
  const pool: Customer[] = [];
  const dom = [...DOMESTIC].sort(() => r.next() - 0.5);
  const foreign = [...FOREIGN].sort(() => r.next() - 0.5);
  for (let i = 0; i < count; i++) {
    const isForeign = i % 5 === 4 && foreign.length > 0;
    if (isForeign) {
      const [name, country, city, currency] = foreign.pop()!;
      pool.push({ id: `${spId}-c${i + 1}`, name, jib: '', country, city, email: `office@${name.split(' ')[0]!.toLowerCase()}.com`, currency, invoices_count: 0, open_amount: '0.00', last_invoice_at: '', kind: 'FOREIGN' });
    } else if (dom.length > 0) {
      const [name, city] = dom.pop()!;
      pool.push({ id: `${spId}-c${i + 1}`, name, jib: String(4400000000000 + r.int(1000000, 9999999) * 100 + i).slice(0, 13), country: 'BA', city, email: `info@${name.split(' ')[0]!.toLowerCase().replace(/[^a-z]/g, '')}.ba`, currency: 'BAM', invoices_count: 0, open_amount: '0.00', last_invoice_at: '', kind: 'DOMESTIC' });
    }
  }
  customerCache.set(spId, pool);
  return pool;
}

/* ---------------- invoices ---------------- */
export type InvoiceStatus = 'draft' | 'issued' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';
export type InvoiceLine = { description: string; qty: number; unit_price: string; amount: string };
export type Invoice = {
  id: string;
  number: string;
  customer_id: string;
  customer: string;
  issued_at: string;
  due_at: string;
  amount: string;
  paid_amount: string;
  currency: string;
  status: InvoiceStatus;
  source: 'created' | 'uploaded';
  lines: InvoiceLine[];
  paid_at?: string;
};

const LINES: [string, number, number][] = [
  ['Izrada web stranice', 1, 1200], ['Održavanje sistema (mjesečno)', 1, 180], ['Konsultantske usluge', 8, 60], ['Dizajn identiteta', 1, 650],
  ['Prevoz robe Banja Luka – Sarajevo', 1, 420], ['Montaža i ugradnja', 6, 45], ['Izrada kuhinje po mjeri', 1, 3400], ['Foto usluge', 1, 380],
  ['Servis vozila', 1, 260], ['Obuka (radionica)', 3, 120], ['Popravka instalacija', 4, 55], ['Materijal', 1, 210],
];

const invoiceCache = new Map<string, Invoice[]>();
export function invoicesOf(spId: string): Invoice[] {
  const cached = invoiceCache.get(spId);
  if (cached) return cached;
  const customers = customersOf(spId);
  const r = rng(spNumber(spId) * 977 + 13);
  const count = r.int(70, 150);
  const dates = Array.from({ length: count }, () => addDays('2026-01-05', r.int(0, 335))).sort();
  const out: Invoice[] = dates.map((issued, i) => {
    const c = r.pick(customers);
    const nLines = r.int(1, 3);
    const lines: InvoiceLine[] = Array.from({ length: nLines }, () => {
      const [description, qty, price] = r.pick(LINES);
      const unit = money(price * (0.8 + r.next() * 0.6));
      return { description, qty, unit_price: unit, amount: mulMoney(unit, qty) };
    });
    const amount = addMoney(...lines.map((l) => l.amount));
    const due = addDays(issued, r.pick([8, 15, 15, 30, 30, 45]));
    const roll = r.next();
    let status: InvoiceStatus = roll < 0.6 ? 'paid' : roll < 0.74 ? 'sent' : roll < 0.84 ? 'issued' : roll < 0.9 ? 'partially_paid' : roll < 0.95 ? 'draft' : 'cancelled';
    if (issued > '2026-11-20' && status === 'paid') status = 'sent';
    if ((status === 'issued' || status === 'sent' || status === 'partially_paid') && due < TODAY) status = 'overdue';
    const paid = status === 'paid' ? amount : status === 'partially_paid' ? mulMoney(amount, 0.4) : '0.00';
    return {
      id: `${spId}-inv-${i + 1}`,
      number: `${String(i + 1).padStart(3, '0')}/2026`,
      customer_id: c.id,
      customer: c.name,
      issued_at: issued,
      due_at: due,
      amount,
      paid_amount: paid,
      currency: c.currency,
      status,
      source: r.chance(0.12) ? 'uploaded' : 'created',
      lines,
      ...(status === 'paid' ? { paid_at: addDays(issued, r.int(3, 28)) } : {}),
    };
  });
  invoiceCache.set(spId, out);
  for (const c of customers) {
    const mine = out.filter((i) => i.customer_id === c.id && i.status !== 'draft' && i.status !== 'cancelled');
    c.invoices_count = mine.length;
    c.open_amount = addMoney('0.00', ...mine.filter((i) => i.status !== 'paid').map((i) => money(Number(i.amount) - Number(i.paid_amount))));
    c.last_invoice_at = mine[mine.length - 1]?.issued_at ?? '';
  }
  return out;
}

/* ---------------- statement lines ---------------- */
export type Resolution = 'AUTO' | 'CONFIRMED' | 'REVIEW' | 'NO_SUGGESTION' | 'MANUAL' | 'IGNORED';
export type StatementLine = {
  id: string;
  posted_at: string;
  counterparty: string;
  description: string;
  reference: string;
  amount: string;
  currency: string;
  direction: 'IN' | 'OUT';
  resolution: Resolution;
  matched: string;
  confidence: number;
  statement: string;
};

const OUT_PAYEES: [string, string, string, number, number][] = [
  ['Poreska uprava RS', 'Doprinosi za penzijsko i invalidsko osiguranje', 'Doprinosi', 180, 420],
  ['Poreska uprava RS', 'Porez na dohodak – akontacija', 'Porez', 40, 260],
  ['Mtel d.o.o.', 'Mjesečni račun za telefon', 'Telekomunikacije', 25, 70],
  ['Elektrokrajina a.d.', 'Račun za električnu energiju', 'Komunalije', 60, 240],
  ['Hifa Petrol', 'Gorivo – kartica', 'Gorivo', 40, 160],
  ['Bingo d.o.o.', 'Kupovina – kartica', 'Materijal', 15, 190],
  ['Amazon Web Services EMEA', 'AWS usage', 'Softver i servisi', 22, 140],
  ['Google Ireland Ltd', 'Google Workspace', 'Softver i servisi', 12, 36],
  ['Biro Račun d.o.o.', 'Knjigovodstvene usluge', 'Knjigovodstvo', 120, 120],
  ['Naknada banke', 'Naknada za vođenje računa', 'Bankarske naknade', 3, 12],
  ['Vodovod a.d.', 'Račun za vodu', 'Komunalije', 14, 45],
  ['Konzum', 'Kupovina – kartica', 'Ostalo', 8, 90],
];

const stmtCache = new Map<string, StatementLine[]>();
export function linesOf(spId: string): StatementLine[] {
  const cached = stmtCache.get(spId);
  if (cached) return cached;
  const customers = customersOf(spId);
  const invoices = invoicesOf(spId).filter((i) => i.status === 'paid' || i.status === 'partially_paid');
  const r = rng(spNumber(spId) * 1777 + 31);
  const out: StatementLine[] = [];
  const total = spNumber(spId) === 1 ? 2600 : r.int(500, 1300);
  for (let i = 0; i < total; i++) {
    const day = addDays('2026-01-02', Math.floor((i / total) * 340));
    const month = day.slice(5, 7);
    const inflow = r.chance(0.28);
    let line: StatementLine;
    if (inflow && invoices.length > 0) {
      const inv = r.pick(invoices);
      const cust = customers.find((c) => c.id === inv.customer_id);
      const roll = r.next();
      const resolution: Resolution = roll < 0.78 ? 'AUTO' : roll < 0.86 ? 'CONFIRMED' : roll < 0.95 ? 'REVIEW' : 'NO_SUGGESTION';
      line = {
        id: `${spId}-ln-${i + 1}`, posted_at: day, counterparty: cust?.name ?? 'Nepoznat uplatilac',
        description: `Uplata po fakturi ${inv.number}`, reference: inv.number.replace('/', '-'),
        amount: inv.paid_amount === '0.00' ? inv.amount : inv.paid_amount, currency: inv.currency, direction: 'IN', resolution,
        matched: resolution === 'NO_SUGGESTION' ? '' : `Faktura ${inv.number}`, confidence: resolution === 'AUTO' ? r.int(96, 100) : resolution === 'REVIEW' ? r.int(55, 88) : resolution === 'CONFIRMED' ? 100 : 0,
        statement: `Izvod ${i % 28 + 1 + (Number(month) - 1) * 28}`,
      };
    } else {
      const [payee, text, category, lo, hi] = r.pick(OUT_PAYEES);
      const roll = r.next();
      const resolution: Resolution = roll < 0.74 ? 'AUTO' : roll < 0.82 ? 'CONFIRMED' : roll < 0.9 ? 'REVIEW' : roll < 0.96 ? 'NO_SUGGESTION' : 'MANUAL';
      line = {
        id: `${spId}-ln-${i + 1}`, posted_at: day, counterparty: payee, description: text, reference: String(r.int(100000, 999999)),
        amount: `-${money(lo + r.next() * (hi - lo))}`, currency: 'BAM', direction: 'OUT', resolution,
        matched: resolution === 'NO_SUGGESTION' ? '' : category, confidence: resolution === 'AUTO' ? r.int(94, 100) : resolution === 'REVIEW' ? r.int(50, 85) : resolution === 'NO_SUGGESTION' ? 0 : 100,
        statement: `Izvod ${i % 28 + 1 + (Number(month) - 1) * 28}`,
      };
    }
    out.push(line);
  }
  out.sort((a, b) => b.posted_at.localeCompare(a.posted_at) || b.id.localeCompare(a.id));
  stmtCache.set(spId, out);
  return out;
}

/* ---------------- monthly overview (firm level) ---------------- */
export type OverviewRow = {
  id: string;
  name: string;
  owner: string;
  activity_type: Sp['activity_type'];
  state: 'ready' | 'review' | 'missing_statement' | 'emailed';
  income: string;
  expenses: string;
  invoices_issued: number;
  invoices_paid: number;
  contributions: string;
  income_tax: string;
  service_fee: string;
  total_due: string;
  limit_progress: number;
  review_count: number;
  currency: 'BAM';
};

let overviewCache: OverviewRow[] | undefined;
export function overviewRows(): OverviewRow[] {
  if (overviewCache) return overviewCache;
  overviewCache = SPS.map((sp, i) => {
    const r = rng(i * 7919 + 3);
    const income = money(r.int(1800, 9800) + r.next());
    const expenses = money(r.int(200, 2600) + r.next());
    const contributions = sp.activity_type === 'MAIN' ? money(r.int(240, 330) + r.next()) : sp.activity_type === 'SUPPLEMENTARY' ? money(r.int(60, 90)) : '0.00';
    const income_tax = money((Number(income) - Number(expenses) * 0) * 0.02 / 2 + r.int(0, 30));
    const service_fee = money(r.pick([60, 80, 100, 120, 150]));
    const review = r.chance(0.55) ? r.int(1, 14) : 0;
    const issued = r.int(4, 18);
    return {
      id: sp.id, name: sp.name, owner: sp.owner, activity_type: sp.activity_type,
      state: i % 7 === 3 ? 'missing_statement' : review > 0 ? 'review' : i % 5 === 0 ? 'emailed' : 'ready',
      income, expenses, invoices_issued: issued, invoices_paid: Math.max(0, issued - r.int(0, 6)),
      contributions, income_tax, service_fee, total_due: addMoney(contributions, income_tax, service_fee),
      limit_progress: r.int(8, 96), review_count: review, currency: 'BAM',
    } satisfies OverviewRow;
  });
  return overviewCache;
}
