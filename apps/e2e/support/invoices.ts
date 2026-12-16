import type { Page } from '@playwright/test';
import type { TFunction } from '@sp/messages';
import { dialog, openFirstRow } from './app';
import { expect } from './fixtures';

/** Fills the invoice dialog: the first customer of the list, and the given lines. Returns the customer's name. */
export async function fillInvoice(page: Page, t: TFunction, lines: { description: string; qty: string; price: string }[], note?: string): Promise<string> {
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
export async function action(page: Page, t: TFunction, label: string): Promise<void> {
  const primary = dialog(page).getByRole('button', { name: label, exact: true });
  if (await primary.isVisible()) return primary.click();
  await moreAction(page, t, label);
}

export async function moreAction(page: Page, t: TFunction, label: string): Promise<void> {
  await dialog(page).getByRole('button', { name: t('common.more') }).click();
  await page.getByRole('menuitem', { name: label }).click();
}

/** A price unique enough for one run, so the list can be searched by amount (search covers number, customer, amount). */
export function uniqCents(): number {
  return 10_000 + Math.floor(Math.random() * 890_000);
}
export const dot = (cents: number) => (cents / 100).toFixed(2);
export const comma = (cents: number) => dot(cents).replace('.', ',');
/** The amount as the UI shows it in ba or en (1.234,56 / 1,234.56): matched on its last digits and decimals. */
export const shown = (cents: number) => new RegExp(`${String(Math.floor(cents / 100) % 1000)}[,.]${dot(cents).slice(-2)}`);

export const invoiceNumber = async (page: Page): Promise<string> => (await dialog(page).getByRole('heading').first().innerText()).trim();


/** Issues an invoice of 1 × `cents` to the first customer and returns its number and customer. */
export async function issueInvoice(page: Page, t: TFunction, sp: string, cents: number, description: string): Promise<{ number: string; customer: string }> {
  await page.goto(`/sp/${sp}/invoices?new=true`);
  const customer = await fillInvoice(page, t, [{ description, qty: '1', price: comma(cents) }]);
  await dialog(page).getByRole('button', { name: t('invoice_form.issue') }).click();
  await expect(page).not.toHaveURL(/new=/);
  await page.goto(`/sp/${sp}/invoices?q=${dot(cents)}`);
  await openFirstRow(page);
  const number = await invoiceNumber(page);
  return { number, customer };
}
