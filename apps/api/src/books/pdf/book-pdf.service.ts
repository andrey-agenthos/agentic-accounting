import { Inject, Injectable } from '@nestjs/common';
import { AppError, can, type BookPdfFile, type BookPdfKind, type FilterAst, type ListInput, type ListOutput } from '@sp/contracts';
import { eq, schema } from '@sp/db';
import { formatDate } from '@sp/domain';
import { recordAudit } from '../../platform/audit';
import type { ScopedContext } from '../../platform/operations';
import { IncomeBookService } from '../../income-book/service/income-book.service';
import { BooksService } from '../books.service';
import { renderBookPdf, type BookColumn, type BookModel, type BookPart } from './book-pdf';

const TITLES: Record<BookPdfKind, string> = {
  KPR: 'Knjiga prihoda',
  KR: 'Knjiga rashoda',
  KPO: 'Knjiga potraživanja i obaveza',
  KSS: 'Knjiga osnovnih sredstava',
};
const FILE: Record<BookPdfKind, string> = { KPR: 'Knjiga_prihoda', KR: 'Knjiga_rashoda', KPO: 'Knjiga_potrazivanja_i_obaveza', KSS: 'Knjiga_osnovnih_sredstava' };
const ACTIVITY: Record<string, string> = { PRIMARY: 'Osnovna djelatnost', SUPPLEMENTARY: 'Dopunska djelatnost', ADDITIONAL: 'Dodatna djelatnost' };

/* Columns of the official forms (spec/resources/Prilog-Knjiga-*.docx); the numbers are the form's own (2 is not printed). */
const KPR_COLUMNS: BookColumn[] = [
  { key: 'no', no: '1', title: 'Red. br.', w: 4 },
  { key: 'date', no: '3', title: 'Datum knjiženja', w: 6 },
  { key: 'description', no: '4', title: 'Opis promjene (naziv, broj i datum dokumenta za knjiženje)', w: 22 },
  { key: 'products', no: '5', title: 'proizvoda', group: 'Naplaćeni prihodi od prodaje', w: 8, money: true },
  { key: 'goods', no: '6', title: 'robe', group: 'Naplaćeni prihodi od prodaje', w: 8, money: true },
  { key: 'services', no: '7', title: 'usluga', group: 'Naplaćeni prihodi od prodaje', w: 8, money: true },
  { key: 'other', no: '8', title: 'Naplaćeni ostali prihodi', w: 8, money: true },
  { key: 'financial', no: '9', title: 'Naplaćeni finansijski prihodi', w: 8, money: true },
  { key: 'total_net', no: '10', title: 'Ukupno naplaćeni prihodi', w: 9, money: true },
  { key: 'pdv', no: '11', title: 'Obračunati PDV', w: 8, money: true },
];
const PAID = 'Plaćeni rashodi';
const KR_COLUMNS: BookColumn[] = [
  { key: 'no', no: '1', title: 'R. br.', w: 3.5 },
  { key: 'date', no: '3', title: 'Datum knjiženja', w: 5.5 },
  { key: 'description', no: '4', title: 'Opis promjene (naziv, broj i datum dokumenta za knjiženje)', w: 17 },
  { key: 'goods', no: '5', title: 'Nabavna vrijednost proizvoda, robe i učinaka', group: PAID, w: 7, money: true },
  { key: 'material', no: '6', title: 'Materijal, gorivo i energija', group: PAID, w: 6.5, money: true },
  { key: 'personal', no: '7', title: 'Bruto zarade, naknade i ostali lični rashodi', group: PAID, w: 7, money: true },
  { key: 'production_services', no: '8', title: 'Proizvodne usluge', group: PAID, w: 6.5, money: true },
  { key: 'other', no: '9', title: 'Ostali rashodi (osim manjkova)', group: PAID, w: 6.5, money: true },
  { key: 'financial', no: '10', title: 'Finansijski rashodi', group: PAID, w: 6.5, money: true },
  { key: 'depreciation', no: '11', title: 'Amortizacija', w: 6.5, money: true },
  { key: 'shortage', no: '12', title: 'Manjak zaliha', w: 6, money: true },
  { key: 'vat', no: '13', title: 'Ulazni PDV', w: 6, money: true },
  { key: 'recognized', no: '14', title: 'UKUPNO rashodi koji se priznaju', w: 7, money: true },
  { key: 'unrecognized', no: '15', title: 'Rashodi koji se ne priznaju', w: 6.5, money: true },
];
const kpoColumns = (party: string, bookCol: string): BookColumn[] => [
  { key: 'no', no: '1', title: 'R. br.', w: 3.5 },
  { key: 'party', no: '2', title: party, w: 15 },
  { key: 'document_number', no: '3', title: 'Br. računa', w: 7 },
  { key: 'document_date', no: '4', title: 'Datum izdavanja računa', w: 6 },
  { key: 'net', no: '5', title: 'Bez PDV', group: 'Fakturisani iznos', w: 7, money: true },
  { key: 'vat', no: '6', title: 'PDV', group: 'Fakturisani iznos', w: 6, money: true },
  { key: 'amount', no: '7', title: 'Ukupno', group: 'Fakturisani iznos', w: 7, money: true },
  { key: 'statement', no: '8', title: 'Broj izvoda', group: 'Naplaćeno', w: 5.5 },
  { key: 'paid_date', no: '9', title: 'Datum', group: 'Naplaćeno', w: 6 },
  { key: 'paid', no: '10', title: 'Iznos', group: 'Naplaćeno', w: 7, money: true },
  { key: 'open_after', no: '11', title: 'Saldo', w: 7, money: true, sum: false },
  { key: 'open_total', no: '12', title: 'Kumulativni saldo', w: 7.5, money: true, sum: false },
  { key: 'book_number', no: '13', title: bookCol, w: 5.5 },
];
const KSS_COLUMNS: BookColumn[] = [
  { key: 'no', no: '1', title: 'R. br.', w: 3.5 },
  { key: 'date', no: '3', title: 'Datum knjiženja', w: 5.5 },
  { key: 'description', no: '4', title: 'Opis promjene (naziv, inventurni broj, datum i broj dokumenta za knjiženje)', w: 19 },
  { key: 'acquisition', no: '5', title: 'Nabavna vrijednost', group: 'Početno stanje', w: 7.5, money: true },
  { key: 'correction', no: '6', title: 'Ispravka vrijednosti', group: 'Početno stanje', w: 7, money: true },
  { key: 'present', no: '7', title: 'Sadašnja vrijednost', group: 'Početno stanje', w: 7, money: true },
  { key: 'life', no: '8', title: 'Vijek upotrebe', w: 4.5 },
  { key: 'rate', no: '9', title: 'Stopa amortizacije', w: 4.5 },
  { key: 'depreciation', no: '10', title: 'Iznos amortizacije', w: 7, money: true },
  { key: 'written_down', no: '11', title: 'Neotpisana vrijednost', w: 7, money: true, sum: false },
  { key: 'sale_value', no: '12', title: 'Prodajna vrijednost', w: 6.5, money: true },
  { key: 'gain', no: '13', title: 'Kapitalni dobitak/ gubitak', w: 6.5, money: true },
  { key: 'kr_number', no: '14', title: 'Red. br. Prilog 2', w: 5 },
];

const yearFilter = (year: number, extra: FilterAst['and'] = []): FilterAst => ({ and: [{ year: { eq: year } }, ...extra] });
const d = (iso: string | null | undefined): string => (iso ? formatDate(iso) : '');
const digits = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '');

/** The PDF of a book of the year in the official layout (business 26.2-26.8). */
@Injectable()
export class BookPdfService {
  constructor(
    @Inject(BooksService) private readonly books: BooksService,
    @Inject(IncomeBookService) private readonly income: IncomeBookService,
  ) {}

  async render(ctx: ScopedContext, spId: string, book: BookPdfKind, year: number, script: 'LATIN' | 'CYRILLIC' = 'LATIN'): Promise<BookPdfFile> {
    if (book === 'KR' && !can(ctx.role, 'expenses:read')) throw new AppError('FORBIDDEN');
    const [sp] = await ctx.tx.select().from(schema.sp).where(eq(schema.sp.id, spId));
    if (!sp) throw new AppError('NOT_FOUND');
    const parts = await this.parts(ctx, spId, book, year);
    const model: BookModel = {
      script, title: TITLES[book], year,
      taxpayer: { owner: sp.ownerName, jmbg: digits(sp.jmbg), homeAddress: sp.homeAddress ?? '' },
      shop: {
        name: sp.name, address: [sp.address, [sp.postalCode, sp.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        activity: sp.activityType ? (ACTIVITY[sp.activityType] ?? '') : '', activityCode: sp.activityCode ?? '', jib: digits(sp.jib),
      },
      parts,
    };
    const bytes = await renderBookPdf(model);
    await recordAudit(ctx.tx, ctx, { action: 'book_pdf.downloaded', entity: 'sp', entityId: spId, spId, after: { book, year, script } });
    return { filename: `${FILE[book]}_${year}${script === 'CYRILLIC' ? '_cir' : ''}.pdf`, content_type: 'application/pdf', data_base64: bytes.toString('base64') };
  }

  private async parts(ctx: ScopedContext, spId: string, book: BookPdfKind, year: number): Promise<BookPart[]> {
    if (book === 'KPR') {
      const rows = await all((i) => this.income.list(ctx, spId, i), yearFilter(year), 'entry_number');
      return [{
        columns: KPR_COLUMNS, labelKey: 'description',
        rows: rows.map((r) => ({
          storno: r.status === 'STORNO',
          cells: {
            no: String(r.entry_number), date: d(r.posted_at), description: r.description,
            products: r.products, goods: r.goods, services: r.services, other: r.other, financial: r.financial, total_net: r.total_net, pdv: r.pdv,
          },
        })),
      }];
    }
    if (book === 'KR') {
      const rows = await all((i) => this.books.krList(ctx, spId, i), yearFilter(year), 'book_number');
      return [{
        columns: KR_COLUMNS, labelKey: 'description',
        rows: rows.map((r) => ({
          storno: r.storno,
          cells: {
            no: String(r.book_number), date: d(r.date), description: r.description,
            goods: r.goods, material: r.material, personal: r.personal, production_services: r.production_services, other: r.other, financial: r.financial,
            depreciation: r.depreciation, shortage: r.shortage, vat: r.vat, recognized: r.recognized, unrecognized: r.unrecognized,
          },
        })),
      }];
    }
    if (book === 'KPO') {
      const summary = await this.books.kpoSummary(ctx, spId, year);
      const part = async (p: 'RECEIVABLE' | 'PAYABLE'): Promise<BookPart> => {
        const rows = await all((i) => this.books.kpoList(ctx, spId, i), yearFilter(year, [{ part: { eq: p } }]), 'date');
        const receivable = p === 'RECEIVABLE';
        return {
          title: receivable ? 'I. Potraživanja od kupaca' : 'II. Obaveze prema dobavljačima',
          columns: kpoColumns(receivable ? 'Naziv kupca' : 'Naziv dobavljača', receivable ? 'Red. br. knjiga prihoda' : 'Red. br. knjiga rashoda'),
          labelKey: 'party',
          opening: { open_total: (receivable ? summary.receivables : summary.payables).brought },
          rows: rows.map((r, i) => {
            const doc = r.kind === 'DOCUMENT' || r.kind === 'OPENING';
            const statement = r.kind === 'WRITE_OFF' ? 'otpis' : r.kind === 'OPENING' ? 'poč. stanje' : (r.statement_number ?? '');
            return {
              cells: {
                no: String(i + 1), party: r.party, document_number: r.document_number, document_date: d(r.document_date),
                net: doc ? r.net : null, vat: doc ? r.vat : null, amount: doc ? r.amount : null, statement: doc && r.kind !== 'OPENING' ? '' : statement,
                paid_date: doc ? '' : d(r.date), paid: doc ? null : r.paid,
                open_after: r.open_after, open_total: r.open_total, book_number: r.book_number === null ? '' : String(r.book_number),
              },
            };
          }),
        };
      };
      return [await part('RECEIVABLE'), await part('PAYABLE')];
    }
    const rows = await all((i) => this.books.kssEntries(ctx, spId, i), yearFilter(year), 'book_number');
    return [{
      columns: KSS_COLUMNS, labelKey: 'description',
      rows: rows.map((r) => {
        const opening = r.kind === 'OPENING' || r.kind === 'ACQUISITION';
        const desc = [r.name, r.inventory_number ? `inv. br. ${r.inventory_number}` : '', r.document ?? ''].filter(Boolean).join(', ');
        return {
          cells: {
            no: String(r.book_number), date: d(r.entry_date), description: desc,
            acquisition: opening ? r.acquisition_value : null,
            correction: opening ? (Number(r.accumulated) - Number(r.depreciation)).toFixed(2) : null,
            present: opening ? (Number(r.acquisition_value) - Number(r.accumulated) + Number(r.depreciation)).toFixed(2) : null,
            life: String(r.useful_life_years), rate: r.rate ? `${Number(r.rate).toFixed(2).replace('.', ',')} %` : '',
            depreciation: r.kind === 'DEPRECIATION' ? r.depreciation : null, written_down: r.written_down,
            sale_value: r.sale_value, gain: r.gain, kr_number: r.kr_number === null ? '' : String(r.kr_number),
          },
        };
      }),
    }];
  }
}

/** Every row of a list, page after page, in ascending order of `sortField`. */
async function all<T>(fetch: (input: ListInput) => Promise<ListOutput<T>>, filter: FilterAst, sortField: string): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await fetch({ first: 200, filter, sort: [{ field: sortField, direction: 'asc' }], ...(after ? { after } : {}) } as ListInput);
    out.push(...page.items);
    if (!page.page_info.has_next || !page.page_info.end_cursor) return out;
    after = page.page_info.end_cursor;
  }
}
