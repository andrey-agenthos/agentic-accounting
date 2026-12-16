import type { Page } from '@playwright/test';
import type { TFunction } from '@sp/messages';
import { dialog, openFirstRow, openRow, search, SP1, toastShown } from '../support/app';
import { as, expect, lastMail, test, uniq } from '../support/fixtures';

test.use(as('accountant'));

/** Fills the invoice dialog: the first customer of the list, and the given lines. Returns the customer's name. */
async function fillInvoice(page: Page, t: TFunction, lines: { description: string; qty: string; price: string }[], note?: string): Promise<string> {
  const d = dialog(page);
  await d.getByLabel(t('invoice_form.customer'), { exact: true }).click();
  const first = page.getByRole('option').first();
  const customer = (await first.innerText()).split('\n')[0]!.trim();
  await first.click();
  for (const [i, line] of lines.entries()) {
    if (i > 0) await d.getByRole('button', { name: t('invoice_form.add_line') }).click();
    await d.getByLabel(t('invoice_form.description'), { exact: true }).nth(i).fill(line.description);
    await d.getByLabel(t('invoice_form.qty'), { exact: true }).nth(i).fill(line.qty);
    await d.getByLabel(t('invoice_form.unit_price'), { exact: true }).nth(i).fill(line.price);
  }
  if (note) await d.getByLabel(t('invoice_form.note'), { exact: true }).fill(note);
  return customer;
}

/** The detail's action: the primary button when it is that one, else the "more" menu item. */
async function action(page: Page, t: TFunction, label: string): Promise<void> {
  const primary = dialog(page).getByRole('button', { name: label, exact: true });
  if (await primary.isVisible()) return primary.click();
  await moreAction(page, t, label);
}

async function moreAction(page: Page, t: TFunction, label: string): Promise<void> {
  await dialog(page).getByRole('button', { name: t('common.more') }).click();
  await page.getByRole('menuitem', { name: label }).click();
}

/** A price unique enough for one run, so the list can be searched by amount (search covers number, customer, amount). */
function uniqCents(): number {
  return 10_000 + Math.floor(Math.random() * 890_000);
}
const dot = (cents: number) => (cents / 100).toFixed(2);
const comma = (cents: number) => dot(cents).replace('.', ',');
/** The amount as the UI shows it in ba or en (1.234,56 / 1,234.56): matched on its last digits and decimals. */
const shown = (cents: number) => new RegExp(`${String(Math.floor(cents / 100) % 1000)}[,.]${dot(cents).slice(-2)}`);

const invoiceNumber = async (page: Page): Promise<string> => (await dialog(page).getByRole('heading').first().innerText()).trim();

test.describe('invoices @phone @en', () => {
  test('draft, edit, issue, pay in two parts', async ({ page, t }) => {
    const id = uniq();
    const p = uniqCents();
    await page.goto(`/sp/${SP1}/invoices`);
    await page.getByRole('button', { name: t('invoices.new') }).click();
    await expect(page).toHaveURL(/new=/);

    // An empty line is refused.
    await dialog(page).getByRole('button', { name: t('invoice_form.save_draft') }).click();
    await expect(dialog(page).getByRole('alert').first()).toBeVisible();

    await fillInvoice(page, t, [
      { description: `Usluga A ${id}`, qty: '2', price: comma(p) },
      { description: `Usluga B ${id}`, qty: '1', price: '50,50' },
    ]);
    // The total follows the lines (2 × p + 50,50).
    await expect(dialog(page).getByText(shown(2 * p + 5050)).locator('visible=true').first()).toBeVisible();
    await dialog(page).getByRole('button', { name: t('invoice_form.save_draft') }).click();
    await expect(page).not.toHaveURL(/new=/);

    await search(page, dot(2 * p + 5050));
    await openRow(page, t('invoices.number_draft'));
    await expect(dialog(page).getByText(`Usluga A ${id}`)).toBeVisible();

    // Edit the draft: the second line becomes 1 × p, then issue it.
    await dialog(page).getByRole('button', { name: t('common.edit') }).click();
    await dialog(page).getByLabel(t('invoice_form.unit_price'), { exact: true }).nth(1).fill(comma(p));
    await expect(dialog(page).getByText(shown(3 * p)).locator('visible=true').first()).toBeVisible();
    await dialog(page).getByRole('button', { name: t('invoice_form.save') }).click();
    await expect(page).not.toHaveURL(/edit=/);
    // A draft is issued from its detail.
    await dialog(page).getByRole('button', { name: t('invoices.detail_issue') }).click();
    await toastShown(page, t('invoices.status_changed'));
    const number = await invoiceNumber(page);
    expect(number).not.toBe(t('invoices.number_draft'));
    await expect(dialog(page).getByText(shown(3 * p)).first()).toBeVisible();

    // A partial payment, then the rest; an amount above the open one is refused.
    await action(page, t, t('invoices.detail_mark_paid'));
    const pay = dialog(page);
    await pay.getByLabel(t('invoices.pay_amount'), { exact: true }).fill(comma(3 * p + 100));
    await pay.getByRole('button', { name: t('invoices.pay_confirm') }).click();
    await expect(pay.getByRole('alert')).toBeVisible();
    await pay.getByLabel(t('invoices.pay_amount'), { exact: true }).fill(comma(p));
    // Not into the income book this time (the toggle off is the less common path).
    await pay.getByRole('switch').click();
    await pay.getByRole('button', { name: t('invoices.pay_confirm') }).click();
    await toastShown(page, t('invoices.paid_recorded'));
    await expect(dialog(page).getByText(t('invoices.detail_open')).first()).toBeVisible();
    await expect(dialog(page).getByText(shown(2 * p)).first()).toBeVisible();

    await action(page, t, t('invoices.detail_mark_paid'));
    await dialog(page).getByRole('button', { name: t('invoices.pay_confirm') }).click();
    await toastShown(page, t('invoices.paid_recorded'));
    await expect(dialog(page).getByText(t('invoice_status.paid')).first()).toBeVisible();
  });
});

test.describe('invoice documents', () => {
  test('issue, PDF, send by email, credit note', async ({ page, t }) => {
    const id = uniq();
    const p = uniqCents();
    await page.goto(`/sp/${SP1}/invoices?new=true`);
    await fillInvoice(page, t, [{ description: `Konsultacije ${id}`, qty: '3', price: comma(p) }]);
    await dialog(page).getByRole('button', { name: t('invoice_form.issue') }).click();
    await expect(page).not.toHaveURL(/new=/);
    await page.goto(`/sp/${SP1}/invoices?q=${dot(3 * p)}`);
    await openFirstRow(page);
    const number = await invoiceNumber(page);

    // PDF download.
    const download = page.waitForEvent('download');
    await dialog(page).getByRole('button', { name: t('invoices.action_pdf') }).click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);

    // Send by email (the log driver prints it).
    await moreAction(page, t, t('invoices.action_send'));
    const send = dialog(page);
    await send.getByLabel(t('invoice_send.to'), { exact: true }).fill('not-an-email');
    await send.getByRole('button', { name: t('invoice_send.submit') }).click();
    await expect(send.getByText(t('invoice_send.err_email'))).toBeVisible();
    const to = `kupac-${id}@e2e.test`;
    await send.getByLabel(t('invoice_send.to'), { exact: true }).fill(to);
    await send.getByRole('button', { name: t('invoice_send.submit') }).click();
    await toastShown(page, t('invoices.sent'));
    await expect.poll(() => lastMail(to) ?? '').toContain('.pdf');
    await expect(dialog(page).getByText(to)).toBeVisible();

    // A credit note for one of the three units.
    await moreAction(page, t, t('invoices.action_credit'));
    const credit = dialog(page);
    await credit.getByRole('radio').nth(1).check();
    await credit.getByLabel(t('invoice_form.qty'), { exact: true }).first().fill('1');
    await credit.getByLabel(t('credit_note.reason'), { exact: true }).fill('Jedan sat nije održan');
    await credit.getByRole('button', { name: t('credit_note.submit') }).click();
    await toastShown(page, t('invoices.credit_created'));
    await expect(dialog(page).getByText(t('invoices.credit_of'))).toBeVisible();
    await expect(dialog(page).getByText(number)).toBeVisible();
    await expect(dialog(page).getByText(shown(p)).first()).toBeVisible();
  });

  test('proforma converts to an invoice', async ({ page, t }) => {
    const id = uniq();
    const p = uniqCents();
    await page.goto(`/sp/${SP1}/invoices?new=true`);
    await dialog(page).getByLabel(t('invoice_form.type'), { exact: true }).click();
    await page.getByRole('option', { name: t('invoice_type.PROFORMA') }).click();
    await fillInvoice(page, t, [{ description: `Predračun ${id}`, qty: '1', price: comma(p) }]);
    await dialog(page).getByRole('button', { name: t('invoice_form.issue') }).click();
    await expect(page).not.toHaveURL(/new=/);
    await page.goto(`/sp/${SP1}/invoices?q=${dot(p)}`);
    await openFirstRow(page);
    await moreAction(page, t, t('invoices.action_convert'));
    await expect(dialog(page).getByText(t('invoice_type.PROFORMA')).first()).toBeVisible();
    await expect(dialog(page).getByText(`Predračun ${id}`)).toBeVisible();
  });

  test('cancel with a reason, duplicate, delete a draft', async ({ page, t }) => {
    const id = uniq();
    const p = uniqCents();
    await page.goto(`/sp/${SP1}/invoices?new=true`);
    await fillInvoice(page, t, [{ description: `Otkazana ${id}`, qty: '1', price: comma(p) }]);
    await dialog(page).getByRole('button', { name: t('invoice_form.issue') }).click();
    await expect(page).not.toHaveURL(/new=/);
    await page.goto(`/sp/${SP1}/invoices?q=${dot(p)}`);
    await openFirstRow(page);

    await moreAction(page, t, t('invoices.detail_cancel'));
    const reason = dialog(page);
    await reason.getByRole('button', { name: t('invoices.detail_cancel') }).or(reason.getByRole('button').last()).last().click();
    await expect(reason.getByText(t('common.required'))).toBeVisible();
    await reason.getByLabel(t('invoices.reason_label'), { exact: true }).fill('Greška u narudžbi');
    await reason.getByRole('button').last().click();
    await toastShown(page, t('invoices.status_changed'));
    await expect(dialog(page).getByText('Greška u narudžbi')).toBeVisible();

    // Duplicate opens a new draft in the editor; saving and deleting it leaves the list as it was.
    await moreAction(page, t, t('invoices.action_duplicate'));
    await toastShown(page, t('invoices.duplicated'));
    await expect(page).toHaveURL(/edit=/);
    await dialog(page).getByRole('button', { name: t('invoice_form.save') }).click();
    await expect(page).not.toHaveURL(/edit=/);
    await page.goto(`/sp/${SP1}/invoices?q=${dot(p)}`);
    await openRow(page, t('invoices.number_draft'));
    await moreAction(page, t, t('invoices.detail_delete'));
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: t('common.delete') }).click();
    await toastShown(page, t('invoices.deleted'));
  });
});

test.describe('invoices as the SP user', () => {
  test.use(as('sp'));
  test('the SP user issues an invoice', async ({ page, t }) => {
    const id = uniq();
    const p = uniqCents();
    await page.goto(`/sp/${SP1}/invoices?new=true`);
    await fillInvoice(page, t, [{ description: `SP faktura ${id}`, qty: '1', price: comma(p) }]);
    await dialog(page).getByRole('button', { name: t('invoice_form.issue') }).click();
    await expect(page).not.toHaveURL(/new=/);
    await page.goto(`/sp/${SP1}/invoices`);
    await search(page, dot(p));
    await expect(page.getByText(shown(p)).first()).toBeVisible();
  });
});
