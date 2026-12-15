import { Inject, Injectable } from '@nestjs/common';
import { AppError, type InvoiceDetail, type InvoicePdf } from '@sp/contracts';
import type { z } from 'zod';
import type { InvoicePreviewSchema } from '@sp/contracts';
import type { ScopedContext } from '../../platform/operations';
import { InvoicesRepository } from '../repository/invoices.repository';
import { DEFAULT_ACCENT, buildModel, type PdfData } from '../pdf/model';
import { renderInvoicePdf } from '../pdf/render';
import { sql } from '@sp/db';
import { InvoicesService } from './invoices.service';
import { rsConfigStore } from '../../taxes/config/rs-config';

/** The printed label of a `bih.pdv.exempt_reasons` code on the document date; the code itself when unknown. */
const exemptLabel = (code: string | null, date: string): string | null => {
  if (!code) return null;
  const list = rsConfigStore.asOf(date).get<{ code: string; label: string }[]>('bih.pdv.exempt_reasons');
  return list.find((r) => r.code === code)?.label ?? code;
};

type Preview = z.infer<typeof InvoicePreviewSchema>;

/**
 * The one PDF path (business 17.2.3): preview, download and the email attachment all call `render`. Template, colour and
 * logo are resolved here at render time, so a change in the SP settings reaches every invoice without its own override
 * (AC-17.2.4).
 */
@Injectable()
export class InvoiceDocumentsService {
  constructor(
    @Inject(InvoicesRepository) private readonly repo: InvoicesRepository,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
  ) {}

  /** The bytes and the file name of a stored document. */
  async render(ctx: ScopedContext, spId: string, id: string): Promise<{ filename: string; bytes: Buffer }> {
    const data = await this.dataOf(ctx, spId, id);
    const model = buildModel(data);
    return { filename: model.fileName, bytes: await renderInvoicePdf(model) };
  }

  async pdf(ctx: ScopedContext, spId: string, id: string): Promise<InvoicePdf> {
    const { filename, bytes } = await this.render(ctx, spId, id);
    return { filename, content_type: 'application/pdf', data_base64: bytes.toString('base64') };
  }

  async preview(ctx: ScopedContext, spId: string, input: Preview): Promise<InvoicePdf> {
    const { issuer, settings } = await this.repo.documentSettings(ctx.tx, spId);
    if (!issuer) throw new AppError('NOT_FOUND');
    const language = input.language ?? (input.draft?.language as 'ba' | 'en' | undefined) ?? (settings?.documentLanguage as 'ba' | 'en' | undefined) ?? 'ba';
    let data: PdfData;
    if (input.draft) {
      const built = await this.invoices.previewValues(ctx, spId, input.draft);
      data = await this.assemble(ctx, spId, {
        kind: built.values.type, number: built.number, issueDate: built.values.issueDate, dueDate: built.values.dueDate, currency: built.values.currency,
        total: built.values.total, totalBam: built.values.totalBam,
        lines: built.lines.map((l) => ({ ...l, vatExemptReason: exemptLabel(l.vatExemptReason ?? null, built.values.issueDate) })), notes: built.values.notes, fiscal: built.values.fiscalReceiptNumber,
        language: built.values.language, customerId: built.values.customerId, accountId: built.values.paymentAccountId ?? null,
        template: built.values.template ?? null, accent: built.values.accentColor ?? null, creditOf: null, refundDue: null,
        vat: built.lines.some((l) => l.vatRate) ? { net: built.values.totalNet ?? built.values.total, vat: built.values.totalVat ?? '0.00', rate: built.lines.find((l) => l.vatRate)!.vatRate! } : null,
      });
    } else {
      data = this.sample(issuer, settings, language);
    }
    data = { ...data, language, ...(input.template ? { template: input.template } : {}), ...(input.accent_color ? { accent: input.accent_color } : {}) };
    const model = buildModel(data);
    const bytes = await renderInvoicePdf(model);
    return { filename: model.fileName, content_type: 'application/pdf', data_base64: bytes.toString('base64') };
  }

  /** Loads a stored document and everything printed on it. */
  async dataOf(ctx: ScopedContext, spId: string, id: string): Promise<PdfData> {
    const inv = await this.repo.stored(ctx.tx, spId, id);
    if (!inv) throw new AppError('NOT_FOUND');
    const lines = await this.repo.lines(ctx.tx, id);
    let creditOf: PdfData['creditOf'] = null;
    let refundDue: string | null = null;
    if (inv.type === 'CREDIT_NOTE' && inv.creditOfInvoiceId) {
      const orig = await this.repo.stored(ctx.tx, spId, inv.creditOfInvoiceId);
      if (orig) creditOf = { number: orig.number ?? '', date: orig.issueDate };
      refundDue = await this.repo.refundDue(ctx.tx, id);
    }
    return this.assemble(ctx, spId, {
      kind: inv.type as PdfData['kind'], number: inv.number, issueDate: inv.issueDate, dueDate: inv.dueDate, currency: inv.currency.trim(), total: inv.total, totalBam: inv.totalBam,
      lines: lines.map((l) => ({
        description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, unitPrice: l.unitPrice, amount: l.amount,
        vatRate: l.vatRate, vatExemptReason: exemptLabel(l.vatExemptReason, inv.issueDate),
      })),
      notes: inv.notes, fiscal: inv.fiscalReceiptNumber, language: inv.language as 'ba' | 'en', customerId: inv.customerId, accountId: inv.paymentAccountId,
      template: (inv.template as 'classic' | 'modern' | null), accent: inv.accentColor, creditOf, refundDue,
      vat: lines.some((l) => l.vatRate !== null) ? { net: inv.totalNet, vat: inv.totalVat, rate: lines.find((l) => l.vatRate !== null)!.vatRate! } : null,
    });
  }

  private async assemble(
    ctx: ScopedContext, spId: string,
    v: {
      kind: PdfData['kind']; number: string | null; issueDate: string; dueDate: string; currency: string; total: string; totalBam: string | null; lines: PdfData['lines'];
      notes: string | null; fiscal: string | null; language: 'ba' | 'en'; customerId: string; accountId: string | null; template: 'classic' | 'modern' | null;
      accent: string | null; creditOf: PdfData['creditOf']; refundDue: string | null;
      vat?: { net: string; vat: string; rate: string } | null;
    },
  ): Promise<PdfData> {
    const { issuer, settings } = await this.repo.documentSettings(ctx.tx, spId);
    const customer = await this.repo.customer(ctx.tx, spId, v.customerId);
    if (!issuer || !customer) throw new AppError('NOT_FOUND');
    const account = v.accountId ? await this.repo.account(ctx.tx, spId, v.accountId) : undefined;
    return {
      kind: v.kind, number: v.number, language: v.language, numberFormat: customer.numberFormat as 'BA' | 'EN',
      issueDate: v.issueDate, dueDate: v.dueDate, placeOfIssue: settings?.placeOfIssue ?? null, currency: v.currency, total: v.total, totalBam: v.totalBam,
      showBamEquivalent: settings?.showBamEquivalent ?? true, lines: v.lines, notes: v.notes, fiscalReceiptNumber: customer.type === 'DOMESTIC_PERSON' ? v.fiscal : null,
      issuer: { name: issuer.name, address: issuer.address, city: issuer.city, postalCode: issuer.postalCode, jib: issuer.jib, activityCode: issuer.activityCode, email: issuer.contactEmail, phone: issuer.phone },
      customer: { name: customer.name, address: customer.address, city: customer.city, postalCode: customer.postalCode, country: customer.country.trim(), taxId: customer.taxId, pdvNumber: customer.pdvNumber },
      account: account ? {
        kind: account.kind === 'FOREIGN' ? 'FOREIGN' : 'DOMESTIC', bankName: account.bankName, bankAddress: account.bankAddress, accountNumber: account.accountNumber,
        iban: account.iban, swift: account.swift, intermediaryBankName: account.intermediaryBankName, intermediarySwift: account.intermediarySwift, currency: account.currency.trim(),
      } : null,
      showPaymentReference: settings?.showPaymentReference ?? false,
      vat: v.vat ? { ...v.vat, issuerPdvNumber: await this.issuerPdvNumber(ctx, spId) } : null,
      nonVatNote: settings?.nonVatNote ?? '{business} nije u sistemu PDV-a.',
      validWithoutStamp: settings?.validWithoutStamp ?? true, footer: settings?.footer ?? null, logo: settings?.logo ?? null,
      template: v.template ?? (settings?.template === 'modern' ? 'modern' : 'classic'), accent: v.accent ?? settings?.accentColor ?? DEFAULT_ACCENT,
      creditOf: v.creditOf, refundDue: v.refundDue,
    };
  }

  /** The sample invoice of the live preview in the settings (business 17.2.4). */
  private sample(issuer: NonNullable<Awaited<ReturnType<InvoicesRepository['documentSettings']>>['issuer']>, settings: Awaited<ReturnType<InvoicesRepository['documentSettings']>>['settings'], language: 'ba' | 'en'): PdfData {
    const ba = language === 'ba';
    const lines = [
      { description: ba ? 'Izrada web stranice' : 'Website development', quantity: '1', unit: ba ? 'usluga' : 'service', unitPrice: '1000.00', amount: '1000.00' },
      { description: ba ? 'Održavanje (mjesečno)' : 'Maintenance (monthly)', quantity: '2', unit: ba ? 'mj' : 'mo', unitPrice: '120.00', amount: '240.00' },
    ];
    return {
      kind: 'INVOICE', number: '042/2026', language, numberFormat: ba ? 'BA' : 'EN', issueDate: '2026-12-07', dueDate: '2026-12-22', placeOfIssue: settings?.placeOfIssue ?? null,
      currency: 'BAM', total: '1240.00', totalBam: null, showBamEquivalent: false, lines, notes: settings?.notes ?? null, fiscalReceiptNumber: null,
      issuer: { name: issuer.name, address: issuer.address, city: issuer.city, postalCode: issuer.postalCode, jib: issuer.jib, activityCode: issuer.activityCode, email: issuer.contactEmail, phone: issuer.phone },
      customer: { name: 'Acme d.o.o.', address: 'Ulica 1', city: 'Banja Luka', postalCode: '78000', country: 'BA', taxId: '4400000000001', pdvNumber: null },
      account: { kind: 'DOMESTIC', bankName: 'Banka', bankAddress: null, accountNumber: '5620000000000000', iban: null, swift: null, intermediaryBankName: null, intermediarySwift: null, currency: 'BAM' }, showPaymentReference: settings?.showPaymentReference ?? false,
      nonVatNote: settings?.nonVatNote ?? '{business} nije u sistemu PDV-a.', validWithoutStamp: settings?.validWithoutStamp ?? true, footer: settings?.footer ?? null, logo: settings?.logo ?? null,
      template: settings?.template === 'modern' ? 'modern' : 'classic', accent: settings?.accentColor ?? DEFAULT_ACCENT, creditOf: null, refundDue: null,
    };
  }

  private async issuerPdvNumber(ctx: ScopedContext, spId: string): Promise<string | null> {
    const r = await ctx.tx.execute(sql`SELECT pdv_number FROM sp WHERE id = ${spId}`);
    return (r.rows[0] as { pdv_number: string | null } | undefined)?.pdv_number ?? null;
  }
}

export type { InvoiceDetail };
