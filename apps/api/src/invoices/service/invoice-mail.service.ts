import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError, canSend, type InvoiceDetail, type InvoiceSendDefaults } from '@sp/contracts';
import type { z } from 'zod';
import type { InvoiceSendSchema } from '@sp/contracts';
import type { ConfigReader } from '@sp/db';
import { renderHtml, userMessageEmail } from '@sp/email';
import { translate } from '@sp/messages';
import { CONFIG } from '../../config/config.module';
import { sarajevoToday } from '../../config/today';
import { recordAudit } from '../../platform/audit';
import type { EmailTransport } from '../../platform/email';
import type { ScopedContext } from '../../platform/operations';
import { EMAIL } from '../../platform/tokens';
import { InvoicesRepository } from '../repository/invoices.repository';
import { InvoiceDocumentsService } from './invoice-documents.service';
import { InvoicesService } from './invoices.service';

/** An attachment over 5 MB is refused (business 17.2.5). */
const MAX_PDF_BYTES = 5 * 1024 * 1024;

/**
 * Sends an invoice, a credit note, a proforma or a payment reminder to the customer (business 17.2.5, Q-IN-01): the PDF of
 * 17.2.3 attached, Reply-To the SP's business email, the SP's name as the sender's display name. Every send is logged per
 * invoice; a failed send is not logged as sent and does not count toward the pooled monthly quota.
 */
@Injectable()
export class InvoiceMailService {
  private readonly log = new Logger(InvoiceMailService.name);
  constructor(
    @Inject(InvoicesRepository) private readonly repo: InvoicesRepository,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(InvoiceDocumentsService) private readonly documents: InvoiceDocumentsService,
    @Inject(EMAIL) private readonly mail: EmailTransport,
    @Inject(CONFIG) private readonly config: ConfigReader,
  ) {}

  /** Subject and message templates per language, the customer's address and what is left of the quota. */
  async defaults(ctx: ScopedContext, spId: string, id: string, kind: 'INVOICE' | 'REMINDER'): Promise<InvoiceSendDefaults> {
    const inv = await this.invoices.get(ctx, spId, id);
    const stored = (await this.repo.stored(ctx.tx, spId, id))!;
    const customer = await this.repo.customer(ctx.tx, spId, stored.customerId);
    const { issuer } = await this.repo.documentSettings(ctx.tx, spId);
    const business = issuer?.name ?? '';
    const params = { number: inv.number ?? '', business, customer: inv.customer, due: inv.due_at, amount: kind === 'REMINDER' ? inv.open_amount : inv.amount, currency: inv.currency };
    const type = inv.type === 'CREDIT_NOTE' ? 'credit_note' : inv.type === 'PROFORMA' ? 'proforma' : 'invoice';
    const prefix = kind === 'REMINDER' ? 'invoice_email.reminder' : `invoice_email.${type}`;
    const lang = inv.language;
    return {
      to: customer?.email ? [customer.email] : [],
      subject: translate(lang, `${prefix}_subject` as never, params),
      message: translate(lang, `${prefix}_body` as never, params),
      remaining_quota: await this.remaining(ctx),
    };
  }

  async send(ctx: ScopedContext, spId: string, id: string, input: z.infer<typeof InvoiceSendSchema>): Promise<InvoiceDetail> {
    const before = await this.invoices.get(ctx, spId, id);
    if (before.version !== input.expected_version) throw new AppError('VERSION_CONFLICT', { current: before });
    if (!canSend(before.status)) throw new AppError('INVALID_STATE');
    if (input.kind === 'REMINDER' && !(before.type === 'INVOICE' && ['ISSUED', 'SENT', 'PARTIALLY_PAID'].includes(before.status))) throw new AppError('INVALID_STATE');
    const left = await this.remaining(ctx);
    if (left !== null && left <= 0) throw new AppError('EMAIL_QUOTA_EXCEEDED');
    const { filename, bytes } = await this.documents.render(ctx, spId, id);
    if (bytes.byteLength > MAX_PDF_BYTES) throw new AppError('VALIDATION_FAILED', undefined, { message: 'invoice_send.err_size' });
    const { issuer } = await this.repo.documentSettings(ctx.tx, spId);
    const scope = { firmId: ctx.firmId, spId, actorId: ctx.actor.id };
    let providerId: string | undefined;
    try {
      // One message per To address; the copies go with the first so nobody gets the same mail twice.
      for (const [k, to] of input.to.entries()) {
        const composed = userMessageEmail({ subject: input.subject, message: input.message });
        const message = {
          to, subject: composed.subject, text: composed.text, html: await renderHtml(composed, 'ba', { variant: 'plain' }), category: 'invoice', ...(k === 0 && input.cc.length ? { cc: input.cc } : {}),
          ...(issuer?.contactEmail ? { replyTo: issuer.contactEmail } : {}), ...(issuer?.name ? { fromName: issuer.name } : {}),
          attachments: [{ filename, content: bytes, contentType: 'application/pdf' }],
        };
        const result = this.mail.deliver ? await this.mail.deliver(message) : await this.mail.send(message);
        if (k === 0 && result && result.id) providerId = result.id;
      }
    } catch (e) {
      this.log.error(`invoice send failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new AppError('EMAIL_FAILED');
    }
    await this.repo.insertEmail(ctx.tx, scope, id, { kind: input.kind, to: input.to, cc: input.cc, subject: input.subject, status: 'SENT', providerId: providerId ?? null });
    if (input.kind === 'INVOICE' && before.status === 'ISSUED') {
      const ok = await this.repo.update(ctx.tx, scope, id, input.expected_version, { status: 'SENT', sentAt: new Date() });
      if (!ok) throw new AppError('VERSION_CONFLICT', { current: await this.repo.find(ctx.tx, spId, id) });
    }
    const after = await this.invoices.get(ctx, spId, id);
    await recordAudit(ctx.tx, ctx, { action: 'invoice.sent', entity: 'invoice', entityId: id, spId, before, after: { ...after, emailKind: input.kind, to: input.to } });
    return after;
  }

  /** Pooled per firm: `invoice_emails_per_month` × active SPs (business 19.4). `null` when there is no limit. */
  private async remaining(ctx: ScopedContext): Promise<number | null> {
    const today = sarajevoToday();
    const perSp = this.config.get<number>('billing.per_sp.invoice_emails_per_month', today);
    if (!Number.isFinite(perSp)) return null;
    const allowance = (await this.repo.activeSpCount(ctx.tx)) * perSp;
    return allowance - (await this.repo.emailsThisMonth(ctx.tx, `${today.slice(0, 7)}-01`));
  }
}
