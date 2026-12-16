import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../app';
import { loadEnv } from '../env';

/**
 * Book test data for one `STANDARD` SP of the dev firm, so every book has rows: Knjiga prihoda (KPR), Knjiga rashoda
 * (KR), Knjiga potraživanja i obaveza (KPO), Knjiga stalnih sredstava (KSS) and, for the months the SP is in PDV, the
 * PDV calculation. Everything goes through the real API as the firm owner (no SQL), so numbering, book rows and totals
 * come from the same code the screens use.
 *
 *   pnpm --filter @sp/api db:seed:sp-books <spId> [--year 2026] [--pdv-year 2027]
 *
 * Year Y covers September-December: invoices paid in full, in part and not at all, a foreign-currency invoice, a credit
 * note, a proforma, income without an invoice and a cancelled entry; expenses in every KR column with deductible shares
 * and a cancelled one; supplier invoices paid, partly paid and open; KPO opening items; fixed assets (one from an
 * expense, one brought in with earlier write-down and then sold) and the year's depreciation run. The PDV year gets
 * January documents with standard and exempt lines, deductible and non-deductible input PDV, and a correction.
 * The SP must exist and be `STANDARD`. Not idempotent: an SP that already has the seed customers is refused.
 * Signs in as SEED_OWNER_EMAIL (default owner@demo.ba) with SEED_PASSWORD (default: the dev password).
 */
const args = process.argv.slice(2);
const spId = args.find((a) => !a.startsWith('--'));
const flag = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
if (!spId) throw new Error('usage: db:seed:sp-books <spId> [--year 2026] [--pdv-year 2027]');
const Y = flag('year', 2026);
const PY = flag('pdv-year', Y + 1);

process.env.STATEMENT_WORKER = 'off';
process.env.LOG_LEVEL ??= 'warn';
const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('refusing to seed book test data under NODE_ENV=production');
const app: NestFastifyApplication = await createApp(env);
await app.init();
const fastify = app.getHttpAdapter().getInstance();
await fastify.ready();

let cookie = '';
async function call(method: HTTPMethods, url: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fastify.inject({
    method, url: `/api${url}`,
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
  const set = res.headers['set-cookie'];
  if (set) cookie = (Array.isArray(set) ? set : [set]).map((c) => c.split(';')[0]).filter((c) => c && !c.endsWith('=')).join('; ');
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
}
/** Calls an SP endpoint and fails loudly on an error, naming the step. */
async function sp(method: HTTPMethods, url: string, body: unknown, step: string): Promise<any> {
  const r = await call(method, `/sp/${spId}${url}`, body);
  if (r.status >= 400) throw new Error(`${step}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
/** Optional steps: a refusal is reported and the seed goes on. */
const skipped: string[] = [];
async function soft<T>(step: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) { skipped.push(`${step}: ${(e as Error).message}`); return undefined; }
}
const d = (year: number, m: number, day: number) => `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

async function main(): Promise<void> {
  const email = process.env.SEED_OWNER_EMAIL || 'owner@demo.ba';
  const signIn = await call('POST', '/auth/sign-in', { email, password: process.env.SEED_PASSWORD || 'demo-password-123' });
  if (signIn.status >= 400) throw new Error(`sign-in as ${email}: HTTP ${signIn.status} ${JSON.stringify(signIn.body)}`);

  const existing = await sp('POST', '/customers/query', { first: 200 }, 'list customers');
  if ((existing.items as { name: string }[]).some((c) => c.name === 'Mikroelektronika d.o.o.')) {
    console.log('This SP already has the seed data (seeding twice would double every book): only the report follows.');
    return report();
  }

  // Bank accounts: the invoices print one, and the EUR invoice needs a foreign account.
  const accounts = (await sp('GET', '/bank-accounts', undefined, 'list bank accounts')).rows as { currency: string }[];
  if (!accounts.some((a) => a.currency === 'BAM')) {
    await sp('POST', '/bank-accounts', { kind: 'DOMESTIC', bank_name: 'Nova banka a.d. Banja Luka', account_number: '555-007-00123456-78', currency: 'BAM', is_default: true }, 'BAM account');
  }
  if (!accounts.some((a) => a.currency === 'EUR')) {
    await sp('POST', '/bank-accounts', { kind: 'FOREIGN', bank_name: 'Nova banka a.d. Banja Luka', iban: 'BA395550070012345679', swift: 'NOBIBA22', currency: 'EUR' }, 'EUR account');
  }

  // Customers.
  const customer = async (body: Record<string, unknown>) => (await sp('POST', '/customers', body, `customer ${body.name}`)).id as string;
  const mikro = await customer({ name: 'Mikroelektronika d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4401234560007', pdv_number: '401234560007', address: 'Jovana Dučića 23', city: 'Banja Luka', postal_code: '78000', payment_terms_days: 15 });
  const agro = await customer({ name: 'Agro Semberija d.o.o.', type: 'DOMESTIC_COMPANY', country: 'BA', tax_id: '4402345670008', address: 'Majevička 12', city: 'Bijeljina', postal_code: '76300', payment_terms_days: 30 });
  const marko = await customer({ name: 'Marko Petrović', type: 'DOMESTIC_PERSON', country: 'BA', city: 'Laktaši' });
  const nordic = await customer({ name: 'Nordic Motors GmbH', type: 'FOREIGN', country: 'DE', tax_id: 'DE298765432', address: 'Industriestraße 8', city: 'München', postal_code: '80331', default_currency: 'EUR', document_language: 'en', number_format: 'EN' });

  // Invoices (KPR from their payments, KPO receivables).
  const line = (description: string, quantity: string, unit_price: string, extra: Record<string, unknown> = {}) => ({ description, quantity, unit: 'kom', unit_price, ...extra });
  const invoice = async (body: Record<string, unknown>) => sp('POST', '/invoices', { issue: true, ...body }, `invoice ${body.issued_at}`);
  const pay = async (inv: { id: string }, paid_on: string, amount?: string) => {
    const cur = await sp('GET', `/invoices/${inv.id}`, undefined, 'invoice get');
    return sp('POST', `/invoices/${inv.id}/payments`, { paid_on, ...(amount ? { amount } : {}), expected_version: cur.version }, `payment ${paid_on}`);
  };
  const i1 = await invoice({ customer_id: mikro, issued_at: d(Y, 9, 15), due_at: d(Y, 9, 30), income_column: 'services', lines: [line('Servis službenih vozila (4 vozila)', '4', '300.00')] });
  await pay(i1, d(Y, 9, 25));
  const i2 = await invoice({ customer_id: marko, issued_at: d(Y, 9, 22), due_at: d(Y, 10, 6), income_column: 'services', lines: [line('Zamjena kvačila', '1', '350.00'), line('Kvačilo set (dio)', '1', '180.00')] });
  await pay(i2, d(Y, 10, 2));
  const i3 = await invoice({ customer_id: agro, issued_at: d(Y, 10, 5), due_at: d(Y, 11, 4), income_column: 'services', lines: [line('Popravka traktora IMT 539', '1', '1600.00'), line('Dijagnostika i podešavanje', '4', '200.00')] });
  await pay(i3, d(Y, 10, 30), '1000.00');
  await pay(i3, d(Y, 11, 20));
  const i4 = await invoice({ customer_id: nordic, issued_at: d(Y, 10, 18), due_at: d(Y, 11, 17), currency: 'EUR', income_column: 'services', language: 'en', lines: [line('Vehicle inspection and repair', '1', '800.00')] });
  await pay(i4, d(Y, 11, 10));
  const i5 = await invoice({ customer_id: mikro, issued_at: d(Y, 11, 6), due_at: d(Y, 11, 21), income_column: 'goods', lines: [line('Zimske gume 205/55 R16', '8', '160.00'), line('Akumulator 74Ah', '2', '285.00')] });
  await pay(i5, d(Y, 12, 5));
  // Open and overdue.
  await invoice({ customer_id: agro, issued_at: d(Y, 11, 14), due_at: d(Y, 11, 30), income_column: 'services', lines: [line('Servis kombajna', '1', '950.00')] });
  // Paid, then a credit note for part of it.
  const i8 = await invoice({ customer_id: mikro, issued_at: d(Y, 12, 2), due_at: d(Y, 12, 17), income_column: 'services', lines: [line('Popravka klime, 3 vozila', '3', '200.00')] });
  await pay(i8, d(Y, 12, 12), '500.00');
  await soft('credit note', async () => {
    const cur = await sp('GET', `/invoices/${i8.id}`, undefined, 'invoice get');
    await sp('POST', `/invoices/${i8.id}/credit-notes`, { lines: [line('Umanjenje: klima na jednom vozilu nije punjena', '1', '100.00')], issued_at: d(Y, 12, 15), reason: 'Reklamacija kupca', expected_version: cur.version }, 'credit note');
  });
  // Open, not yet due.
  await invoice({ customer_id: marko, issued_at: d(Y, 12, 10), due_at: d(Y, 12, 31), income_column: 'services', lines: [line('Mali servis (ulje, filteri)', '1', '420.00')] });
  // A proforma: in no book.
  await sp('POST', '/invoices', { type: 'PROFORMA', customer_id: agro, issued_at: d(Y, 12, 14), due_at: d(Y, 12, 28), income_column: 'services', lines: [line('Generalni servis traktora (ponuda)', '1', '2200.00')] }, 'proforma');

  // KPR entries without an invoice, and a cancelled one.
  await sp('POST', '/income-book', { posted_at: d(Y, 10, 15), description: 'Gotovinska naplata – zamjena pakni', column: 'services', amount: '230.00', customer_id: marko }, 'cash income');
  await sp('POST', '/income-book', { posted_at: d(Y, 11, 28), description: 'Prodaja polovnih dijelova', column: 'goods', amount: '145.00' }, 'goods income');
  await sp('POST', '/income-book', { posted_at: d(Y, 12, 1), description: 'Kamata na sredstva na računu', column: 'financial', amount: '3.40' }, 'financial income');
  const wrong = await sp('POST', '/income-book', { posted_at: d(Y, 12, 3), description: 'Pogrešno uneseno', column: 'other', amount: '90.00' }, 'income to cancel');
  await soft('income storno', () => sp('DELETE', `/income-book/${wrong.id}`, undefined, 'income storno'));

  // Supplier invoices (KPO payables) and expenses (KR).
  const supplier = async (body: Record<string, unknown>) => (await sp('POST', '/supplier-invoices', body, `supplier invoice ${body.number}`)) as { id: string };
  const siParts1 = await supplier({ supplier_name: 'Auto Kelt d.o.o.', supplier_tax_id: '4403456780009', number: 'AK-2219', invoice_date: d(Y, 9, 4), received_date: d(Y, 9, 5), due_date: d(Y, 9, 19), net_amount: '940.17', vat_amount: '159.83', vat_deductible: false });
  const siLift = await supplier({ supplier_name: 'Alati Profi d.o.o.', supplier_tax_id: '4404567890000', number: 'AP-88/' + Y, invoice_date: d(Y, 9, 9), received_date: d(Y, 9, 10), due_date: d(Y, 9, 30), net_amount: '8119.66', vat_amount: '1380.34', vat_deductible: false, note: 'Hidraulična dizalica, stalno sredstvo' });
  const siParts2 = await supplier({ supplier_name: 'Auto Kelt d.o.o.', supplier_tax_id: '4403456780009', number: 'AK-2754', invoice_date: d(Y, 11, 10), received_date: d(Y, 11, 11), due_date: d(Y, 12, 10), net_amount: '1196.58', vat_amount: '203.42', vat_deductible: false });
  await supplier({ supplier_name: 'Mobis Dijelovi d.o.o.', supplier_tax_id: '4405678900001', number: 'MD-0412', invoice_date: d(Y, 12, 11), received_date: d(Y, 12, 12), due_date: d(Y + 1, 1, 10), net_amount: '1837.61', vat_amount: '312.39', vat_deductible: false });

  const categories = (await sp('GET', '/expense-categories', undefined, 'categories')).items as { id: string; name_ba: string; archived: boolean }[];
  const cat = (...names: string[]) => categories.find((c) => !c.archived && names.some((n) => c.name_ba.toLowerCase().includes(n)))?.id ?? null;
  const expense = async (date: string, title: string, amount: string, fields: Record<string, unknown> = {}, supplierName?: string) => {
    const made = await sp('POST', '/expenses', { date, title, amount, currency: 'BAM', ...(supplierName ? { supplier: supplierName } : {}) }, `expense ${title}`);
    if (Object.keys(fields).length === 0) return made;
    return sp('PUT', `/expenses/${made.id}`, { expected_version: made.version, title, category_id: made.category_id ?? null, ...fields }, `expense fields ${title}`);
  };
  await expense(d(Y, 9, 12), 'Rezervni dijelovi – Auto Kelt AK-2219', '1100.00', { book_column: 'GOODS', category_id: cat('dijelov', 'roba', 'materijal'), supplier_invoice_id: siParts1.id }, 'Auto Kelt d.o.o.');
  await expense(d(Y, 9, 16), 'Motorno ulje i maziva', '260.00', { book_column: 'MATERIAL', category_id: cat('materijal') });
  await expense(d(Y, 9, 30), 'Naknada za vođenje računa', '6.00', { book_column: 'FINANCIAL', category_id: cat('bank', 'provizij') });
  for (const m of [10, 11, 12]) {
    await expense(d(Y, m, 3), `Zakup radionice ${String(m).padStart(2, '0')}/${Y}`, '450.00', { book_column: 'OTHER', category_id: cat('zakup', 'kirij') }, 'Kuća Nekretnine d.o.o.');
    await expense(d(Y, m, 8), `Mtel – telefon i internet ${String(m).padStart(2, '0')}/${Y}`, (59.9 + m - 10).toFixed(2), { book_column: 'OTHER', category_id: cat('telefon', 'komunikac') }, 'Mtel a.d. Banja Luka');
    await expense(d(Y, m, 11), `Električna energija ${String(m).padStart(2, '0')}/${Y}`, (84.3 + (m - 10) * 12.5).toFixed(2), { book_column: 'OTHER', category_id: cat('struj', 'energ', 'režij') }, 'Elektrokrajina a.d. Banja Luka');
    await expense(d(Y, m, 14), `Doprinosi ${String(m - 1).padStart(2, '0')}/${Y}`, '702.40', { book_column: 'PERSONAL', category_id: cat('doprinos') }, 'Poreska uprava Republike Srpske');
    await expense(d(Y, m, 30), 'Naknada za vođenje računa', '6.00', { book_column: 'FINANCIAL', category_id: cat('bank', 'provizij') });
  }
  await expense(d(Y, 10, 20), 'Gorivo – službeno i privatno vozilo', '120.00', { book_column: 'MATERIAL', deductible_share: '0.5', category_id: cat('gorivo') }, 'Nestro Petrol a.d.');
  await expense(d(Y, 11, 3), 'Vulkanizerske usluge (podizvođač)', '300.00', { book_column: 'PRODUCTION_SERVICES' }, 'Vulkanizer Brzi');
  await expense(d(Y, 11, 25), 'Rezervni dijelovi – Auto Kelt AK-2754 (djelimično)', '780.00', { book_column: 'GOODS', category_id: cat('dijelov', 'roba', 'materijal'), supplier_invoice_id: siParts2.id }, 'Auto Kelt d.o.o.');
  await expense(d(Y, 12, 20), 'Reprezentacija – poslovni ručak', '85.00', { book_column: 'OTHER', deductible_share: '0.3', category_id: cat('reprezent') });
  await expense(d(Y, 12, 31), 'Kalo i rastur – ulje', '35.00', { book_column: 'INVENTORY_SHORTAGE' });
  const paper = await expense(d(Y, 12, 5), 'Kancelarijski materijal (pogrešan unos)', '40.00', { book_column: 'OTHER' });
  await soft('expense storno', () => sp('DELETE', `/expenses/${paper.id}`, undefined, 'expense storno'));
  // The lift is paid from the account, and is a fixed asset, not a KR expense.
  const liftPaid = await expense(d(Y, 9, 20), 'Hidraulična dizalica – Alati Profi', '9500.00', { supplier_invoice_id: siLift.id }, 'Alati Profi d.o.o.');
  const laptop = await expense(d(Y, 12, 1), 'Laptop za dijagnostiku', '2400.00', {}, 'Mikro Shop d.o.o.');

  // KPO opening state.
  await soft('KPO opening receivable', () => sp('POST', '/books/kpo/opening', { part: 'RECEIVABLE', party: 'Stari kupac s.p.', document_number: 'F-31/' + (Y - 1), document_date: d(Y - 1, 12, 15), amount: '250,00', settled_on: d(Y, 10, 15) }, 'opening receivable'));
  await soft('KPO opening payable', () => sp('POST', '/books/kpo/opening', { part: 'PAYABLE', party: 'Auto Kelt d.o.o.', document_number: 'AK-1980', document_date: d(Y - 1, 12, 20), amount: '410,00' }, 'opening payable'));

  // KSS: assets, a disposal and the year's depreciation (which writes KR rows).
  await sp('POST', '/books/kss/assets', { name: 'Hidraulična dizalica za vozila', inventory_number: 'OS-001', acquired_on: d(Y, 9, 20), document_number: 'AP-88/' + Y, document_date: d(Y, 9, 9), value: '9500', useful_life_years: 10, expense_id: liftPaid.id, supplier_invoice_id: siLift.id }, 'asset lift');
  await sp('POST', '/books/kss/assets', { name: 'Dijagnostički uređaj OBD', inventory_number: 'OS-002', acquired_on: d(Y, 10, 5), value: '3600', useful_life_years: 5 }, 'asset diagnostics');
  await sp('POST', '/books/kss/assets', { name: 'Laptop za dijagnostiku', inventory_number: 'OS-003', acquired_on: d(Y, 12, 1), value: '2400', useful_life_years: 4, expense_id: laptop.id }, 'asset laptop');
  const compressor = await soft('asset brought in', () => sp('POST', '/books/kss/assets', { name: 'Kompresor 200 l', inventory_number: 'OS-004', acquired_on: d(Y, 9, 2), value: '1800', opening_depreciation: '900', useful_life_years: 10, note: 'Unesen u djelatnost pri registraciji' }, 'asset compressor'));
  await sp('POST', '/books/kss/depreciate', { year: Y }, 'depreciation');
  if (compressor) {
    await soft('asset disposal', async () => {
      const cur = await sp('GET', `/books/kss/assets/${compressor.id}`, undefined, 'asset get');
      await sp('POST', `/books/kss/assets/${compressor.id}/dispose`, { disposed_on: d(Y, 12, 15), sale_value: '700', expected_version: cur.version }, 'asset dispose');
      await sp('POST', '/books/kss/depreciate', { year: Y }, 'depreciation after disposal');
    });
  }

  // PDV: January of the PDV year.
  await soft(`PDV ${PY}`, async () => {
    const opts = await sp('POST', '/invoices/vat-options', { issued_at: d(PY, 1, 5) }, 'vat options');
    const exempt = (opts.exempt_reasons as { code: string }[])[0]?.code;
    const p1 = await invoice({ customer_id: mikro, issued_at: d(PY, 1, 5), due_at: d(PY, 1, 20), income_column: 'services', lines: [line('Servis vozila', '2', '400.00'), line('Ulje i filteri', '2', '85.00')] });
    await pay(p1, d(PY, 1, 15));
    await invoice({ customer_id: agro, issued_at: d(PY, 1, 12), due_at: d(PY, 2, 11), income_column: 'services', lines: [line('Popravka traktora', '1', '1250.00')] });
    if (exempt) await invoice({ customer_id: nordic, issued_at: d(PY, 1, 14), due_at: d(PY, 2, 13), currency: 'EUR', income_column: 'services', language: 'en', lines: [line('Repair services (export)', '1', '600.00', { vat_rate: '0', vat_exempt_reason: exempt })] });
    const siP = await supplier({ supplier_name: 'Auto Kelt d.o.o.', supplier_tax_id: '4403456780009', number: 'AK-3011', invoice_date: d(PY, 1, 8), received_date: d(PY, 1, 9), due_date: d(PY, 1, 23), net_amount: '1000.00', vat_amount: '170.00', vat_deductible: true });
    await supplier({ supplier_name: 'Nestro Petrol a.d.', number: 'NP-55102', invoice_date: d(PY, 1, 10), received_date: d(PY, 1, 10), net_amount: '100.00', vat_amount: '17.00', vat_deductible: false, note: 'Gorivo za lično vozilo' });
    await expense(d(PY, 1, 20), 'Rezervni dijelovi – Auto Kelt AK-3011', '1170.00', { book_column: 'GOODS', vat_amount: '170.00', supplier_invoice_id: siP.id }, 'Auto Kelt d.o.o.');
    await sp('PUT', '/pdv/adjustment', { period: `${PY}-01`, amount: '-12.50', reason: 'Ispravka ulaznog PDV-a iz decembra' }, 'pdv adjustment');
  });

  await report();
}

/** What each book holds now. */
async function report(): Promise<void> {
  const kpr = await sp('POST', '/income-book/summary', { year: Y }, 'KPR summary');
  const kr = await sp('POST', '/books/kr/query', { first: 200, filter: { and: [{ year: { eq: Y } }] } }, 'KR');
  const kpo = await sp('POST', '/books/kpo/summary', { year: Y }, 'KPO summary');
  const kss = await sp('POST', '/books/kss/query', { first: 200, filter: { and: [{ year: { eq: Y } }] } }, 'KSS');
  const pdv = await soft('PDV year', () => sp('POST', '/pdv/year', { year: PY }, 'PDV year'));
  for (const book of ['KPR', 'KR', 'KPO', 'KSS'] as const) await sp('POST', '/books/pdf', { book, year: Y }, `${book} PDF`);
  console.log(`Seeded books for SP ${spId}:`);
  console.log(`  KPR ${Y}: ${kpr.count} entries, total ${kpr.totals.total}`);
  console.log(`  KR  ${Y}: ${kr.items.length} rows`);
  console.log(`  KPO ${Y}: receivables ${JSON.stringify(kpo.receivables)}, payables ${JSON.stringify(kpo.payables)}`);
  console.log(`  KSS ${Y}: ${kss.items.length} entries`);
  console.log(`  PDV ${PY}: ${pdv ? JSON.stringify(pdv).slice(0, 400) : 'not available'}`);
  console.log(`  Book PDFs for ${Y} render.`);
  if (skipped.length) console.log(`Skipped:\n  ${skipped.join('\n  ')}`);
}

try {
  await main();
} finally {
  await app.close();
}
