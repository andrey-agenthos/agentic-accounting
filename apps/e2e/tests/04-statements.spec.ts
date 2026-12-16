import type { Page } from '@playwright/test';
import { confirm, dialog, listRow, openRow, pick, search, spId, toastShown } from '../support/app';
import { as, expect, test, uniq } from '../support/fixtures';
import { dot, issueInvoice, shown, uniqCents } from '../support/invoices';

test.use(as('accountant'));

/** A statement file the fake parser reads back exactly (apps/api/src/statements/adapters/fake-parser.ts). */
function statementPdf(number: string, lines: { day: number; cents: number; payer: string; description: string; reference?: string }[]): Buffer {
  const today = new Date();
  const ym = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const opening = 100_000;
  let balance = opening, totalIn = 0, totalOut = 0;
  const parsed = lines.map((l, i) => {
    balance += l.cents;
    if (l.cents > 0) totalIn += l.cents; else totalOut -= l.cents;
    return {
      posted_at: `${ym}-${String(l.day).padStart(2, '0')}`, amount: dot(l.cents), description: l.description, counterparty_name: l.payer,
      counterparty_account: null, reference: l.reference ?? null, bank_reference: `E2E${uniq()}${i}`, balance_after: dot(balance),
    };
  });
  // A fresh account per run: lines of a period a booked statement of the same account covers are skipped as overlap.
  const statement = {
    bank_name: 'Nova banka a.d. Banja Luka', account_number: `555-000-${String(Date.now() % 1e7).padStart(7, '0')}-11`, iban: null, statement_number: number,
    period_from: `${ym}-01`, period_to: `${ym}-${String(Math.max(...lines.map((l) => l.day))).padStart(2, '0')}`, currency: 'BAM',
    opening_balance: dot(opening), closing_balance: dot(balance), total_in: dot(totalIn), total_out: dot(totalOut), warnings: [], lines: parsed,
  };
  return Buffer.from(`%PDF-1.4\n%FAKE-STATEMENTS ${JSON.stringify([statement])}`);
}

/** Lines are dated today: matching only pairs a payment with an invoice issued before it (plus a tolerance). */
const today = () => new Date().getDate();

/** Uploads the file and returns the upload's row in the dialog (it lists recent uploads too). */
async function upload(page: Page, sp: string, file: Buffer) {
  const name = `izvod-${uniq()}.pdf`;
  await page.goto(`/sp/${sp}/statements?new=true`);
  await dialog(page).locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: file });
  return dialog(page).locator('li, [role="listitem"], div').filter({ hasText: name }).last();
}

test.describe('bank statements and matching @phone', () => {
  test('upload, match an invoice payment, classify the rest, see it in the income book', async ({ page, t }) => {
    const sp = spId(3);
    const invoiceCents = uniqCents();
    const { number, customer } = await issueInvoice(page, t, sp, invoiceCents, `Usluga za izvod ${uniq()}`);
    const unknownCents = uniqCents();
    const expenseCents = -uniqCents();

    // Payers unique per run: what a decision teaches (a rule) would answer the next run's lines on its own.
    const run = uniq();
    const statementNumber = `E2E-${run}`;
    const row = await upload(page, sp, statementPdf(statementNumber, [
      { day: today(), cents: invoiceCents, payer: customer, description: `Uplata po fakturi ${number}`, reference: number },
      { day: today(), cents: unknownCents, payer: `NEPOZNATI ${run} d.o.o.`, description: 'Uplata za usluge' },
      { day: today(), cents: expenseCents, payer: `Telekom ${run} d.o.o.`, description: 'Mjesečni račun za telefon' },
    ]));
    await expect(row.getByText(t('statements.upload_statements', { count: 1 }))).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');

    // The lines are listed with their amounts (searched: the phone list loads page by page).
    await page.goto(`/sp/${sp}/statements`);
    await search(page, run);
    await expect(listRow(page, shown(unknownCents)).first()).toBeVisible();
    await expect(listRow(page, shown(-expenseCents)).first()).toBeVisible();
    await search(page, number);
    await expect(listRow(page, shown(invoiceCents)).first()).toBeVisible();

    // The invoice payment is matched on its own (same amount, payer and reference): it is not in the review queue.
    await page.goto(`/sp/${sp}/review?q=${run}`);
    await expect(listRow(page, shown(unknownCents)).first()).toBeVisible();
    await expect(listRow(page, shown(invoiceCents))).toHaveCount(0);

    // The unknown payer is income without an invoice, the phone bill an expense.
    for (const [cents, cls] of [[unknownCents, 'line_class.INCOME_NO_INVOICE'], [expenseCents, 'line_class.EXPENSE']] as const) {
      await page.goto(`/sp/${sp}/review?q=${run}`);
      await openRow(page, shown(Math.abs(cents)));
      const other = dialog(page);
      // "Drugačiji odgovor" is folded when the line has suggestions; open it unless it already is.
      const disclosure = other.getByRole('button', { name: t('review.other_options') });
      await expect(disclosure.or(other.getByLabel(t('review.pick_type'), { exact: true })).first()).toBeVisible();
      if (await disclosure.isVisible() && (await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click();
      await pick(other, page, t('review.pick_type'), t(cls));
      await other.getByRole('button', { name: t('review.apply') }).click();
      await toastShown(page, t('review.undo_toast'));
    }

    // Booking the statement applies the decisions: the invoice is paid.
    await page.goto(`/sp/${sp}/statement-files?q=${statementNumber}`);
    await openRow(page, statementNumber);
    await dialog(page).getByRole('button', { name: t('statement_files.book') }).click();
    await confirm(page, t('statement_files.book'));
    await toastShown(page, t('statement_files.booked'));
    await page.goto(`/sp/${sp}/invoices?q=${dot(invoiceCents)}`);
    await expect(page.getByText(t('invoice_status.paid')).first()).toBeVisible();

    // Both incomes reach the income book.
    await page.goto(`/sp/${sp}/income-book?q=${number}`);
    await expect(listRow(page, shown(invoiceCents)).first()).toBeVisible();
    await page.goto(`/sp/${sp}/income-book?q=${run}`);
    await expect(listRow(page, shown(unknownCents)).first()).toBeVisible();
  });

  test('a file the parser cannot read is reported', async ({ page, t }) => {
    const row = await upload(page, spId(3), Buffer.from('%PDF-1.4\n%FAKE-FAIL:PASSWORD_PROTECTED'));
    await expect(row.getByText(t('statements.failure.PASSWORD_PROTECTED')).first()).toBeVisible({ timeout: 30_000 });
  });
});
