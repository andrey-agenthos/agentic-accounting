import type { Page } from '@playwright/test';
import pg from 'pg';
import { dialog, isPhone, listRow, openRow, pick, search, spId, toastShown } from '../support/app';
import { E2E_DB, PG_SUPER_URL } from '../support/env';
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

    // Nobody books it: the statement is booked on import and each decision acts at once.
    await page.goto(`/sp/${sp}/statement-files?q=${statementNumber}`);
    await openRow(page, statementNumber);
    await expect(dialog(page).getByText(t('statement_status.BOOKED')).first()).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: t('statement_files.book'), exact: true })).toHaveCount(0);
    await page.goto(`/sp/${sp}/invoices?q=${dot(invoiceCents)}`);
    await expect(page.getByText(t('invoice_status.paid')).first()).toBeVisible();

    // Both incomes reach the income book.
    await page.goto(`/sp/${sp}/income-book?q=${number}`);
    await expect(listRow(page, shown(invoiceCents)).first()).toBeVisible();
    await page.goto(`/sp/${sp}/income-book?q=${run}`);
    await expect(listRow(page, shown(unknownCents)).first()).toBeVisible();
    // The phone bill is an expense.
    await page.goto(`/sp/${sp}/expenses?q=${run}`);
    await expect(listRow(page, shown(-expenseCents)).first()).toBeVisible();
  });

  test('a statement that does not add up stays unbooked and says why', async ({ page, t }) => {
    const number = `E2E-${uniq()}`;
    const broken = statementPdf(number, [{ day: today(), cents: 10_000, payer: 'Platilac', description: 'Uplata' }]).toString().replace('"closing_balance":"1100.00"', '"closing_balance":"1.00"');
    const row = await upload(page, spId(3), Buffer.from(broken));
    await expect(row.getByText(t('statements.upload_statements', { count: 1 }))).toBeVisible({ timeout: 30_000 });
    await page.goto(`/sp/${spId(3)}/statement-files?q=${number}`);
    await openRow(page, number);
    await expect(dialog(page).getByText(t('statement_files.blocked.BALANCE_MISMATCH'))).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: t('statement_files.book'), exact: true })).toBeDisabled();
  });

  test('a statement that repeats another one says which, and "count both" books it', async ({ page, t }) => {
    const [first, second] = [`E2E-${uniq()}`, `E2E-${uniq()}`];
    // One file with both: uploads are started at a limited rate per minute.
    const parsed = [[first, 'Prvi'], [second, 'Drugi']].map(([number, payer], i) => ({
      ...JSON.parse(statementPdf(number!, [{ day: today(), cents: 10_000, payer: payer!, description: 'Uplata' }]).toString().split('%FAKE-STATEMENTS ')[1]!)[0],
      account_number: `555-${i}00-${String(Date.now() % 1e7).padStart(7, '0')}-11`,
    }));
    const row = await upload(page, spId(3), Buffer.from(`%PDF-1.4\n%FAKE-STATEMENTS ${JSON.stringify(parsed)}`));
    await expect(row.getByText(t('statements.upload_statements', { count: 2 }))).toBeVisible({ timeout: 30_000 });
    // The stand-in for VorxOS never finds a pair, so the second one is held here as the check would have held it.
    const db = new pg.Client({ connectionString: `${PG_SUPER_URL}/${E2E_DB}` });
    await db.connect();
    let account: string;
    try {
      await expect.poll(async () => (await db.query(`SELECT 1 FROM statement WHERE statement_number = ANY($1) AND status = 'BOOKED'`, [[first, second]])).rowCount).toBe(2);
      await db.query(`UPDATE statement SET status = 'PARSED', booked_at = NULL, duplicate_check = 'OPEN', duplicate_checked_at = now(),
        duplicate_of = (SELECT jsonb_build_array(jsonb_build_object('statement_id', id, 'kind', 'SAME_STATEMENT')) FROM statement WHERE statement_number = $1) WHERE statement_number = $2`, [first, second]);
      account = (await db.query(`SELECT account_number FROM statement WHERE statement_number = $1`, [second])).rows[0].account_number;
    } finally {
      await db.end();
    }
    // The account filter another screen links to carries its own label.
    await page.goto(`/sp/${spId(3)}/statement-files?filter=${Buffer.from(JSON.stringify([{ field: 'account_number', op: 'in', value: [account] }])).toString('base64url')}`);
    await expect(listRow(page, second).first()).toBeVisible();
    if (isPhone(page)) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.screen.width)).toBe(true);
      await page.getByRole('button', { name: t('filter.add') }).click();
      await expect(dialog(page).getByText(account)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } else await expect(page.getByText(account).first()).toBeVisible();
    await openRow(page, second);
    const sheet = dialog(page);
    await expect(sheet.getByText(t('statement_files.blocked.DUPLICATE_STATEMENT'))).toBeVisible();
    await expect(sheet.getByText(t('statement_files.sheet_title', { number: first }))).toBeVisible();
    await expect(sheet.getByRole('button', { name: t('statement_files.book'), exact: true })).toBeDisabled();
    await sheet.getByRole('button', { name: t('statement_files.count_both') }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: t('statement_files.count_both') }).click();
    await expect(sheet.getByText(t('statement_files.blocked.DUPLICATE_STATEMENT'))).toBeHidden({ timeout: 15_000 });
    await expect(sheet.getByText(t('statement_status.BOOKED')).first()).toBeVisible({ timeout: 15_000 });
  });

  test('a file the parser cannot read is reported', async ({ page, t }) => {
    const row = await upload(page, spId(3), Buffer.from('%PDF-1.4\n%FAKE-FAIL:PASSWORD_PROTECTED'));
    await expect(row.getByText(t('statements.failure.PASSWORD_PROTECTED')).first()).toBeVisible({ timeout: 30_000 });
  });
});
