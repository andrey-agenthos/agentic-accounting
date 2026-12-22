import type { Page } from '@playwright/test';
import { SP1, confirm, dialog, isPhone, listRow, openRow, spId, toastShown } from '../support/app';
import { as, expect, test, uniq } from '../support/fixtures';
import { issueInvoice, uniqCents } from '../support/invoices';

test.use(as('owner'));

const SP = spId(4);

/** A one-line statement of an account the entrepreneur does not have yet (the fake parser reads it back exactly). */
function statementPdf(account: string, number: string, payer: string): Buffer {
  const line = { posted_at: '2026-11-05', amount: '150.00', description: 'Uplata za usluge', counterparty_name: payer, counterparty_account: null, reference: null, bank_reference: `E2E${number}`, balance_after: '1150.00' };
  return Buffer.from(`%PDF-1.4\n%FAKE-STATEMENTS ${JSON.stringify([{
    bank_name: 'Nova banka a.d. Banja Luka', account_number: account, iban: null, statement_number: number, period_from: '2026-11-01', period_to: '2026-11-30', currency: 'BAM',
    opening_balance: '1000.00', closing_balance: '1150.00', total_in: '150.00', total_out: '0.00', warnings: [], lines: [line],
  }])}`);
}
const digitsOf = (account: string) => account.replace(/\D/g, '');
const freshAccount = () => `555-000-${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}-11`;

/** Calls the app's API as the signed-in user, for the set-up steps that other specs already test on screen. */
const api = <T>(page: Page, method: string, path: string, body?: unknown) => page.evaluate(async ([m, p, b]) => {
  const r = await fetch(`/api${p}`, { method: m as string, headers: b === undefined ? {} : { 'content-type': 'application/json' }, ...(b === undefined ? {} : { body: JSON.stringify(b) }) });
  if (!r.ok) throw new Error(`${m} ${p}: ${r.status} ${await r.text()}`);
  return r.json();
}, [method, path, body] as const) as Promise<T>;

async function uploadStatement(page: Page, sp: string, account: string, number: string, payer = 'Kupac d.o.o.') {
  const name = `izvod-${number}.pdf`;
  await page.goto(`/sp/${sp}/statements?new=true`);
  await dialog(page).locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: statementPdf(account, number, payer) });
  await expect.poll(async () => (await api<{ items: unknown[] }>(page, 'POST', `/sp/${sp}/statements/query`, { first: 50, filter: { and: [{ statement_number: { eq: number } }] } })).items.length, { timeout: 30_000 }).toBe(1);
}
const accountRow = (page: Page, account: string) => page.locator('main li').filter({ hasText: digitsOf(account) });

test.describe('bank account added from a statement @phone @en', () => {
  test('its statement keeps it; the dialog opens that statement, and once it is deleted the account goes', async ({ page, t }) => {
    const account = freshAccount();
    const number = `A-${uniq()}`;
    await uploadStatement(page, SP, freshAccount(), `B-${uniq()}`); // Another account: its statement must not be in the opened list.
    await uploadStatement(page, SP, account, number);

    await page.goto(`/sp/${SP}/settings?tab=bank`);
    const row = accountRow(page, account);
    await expect(row.getByText(t('settings.bank_from_statement'))).toBeVisible();
    await row.getByRole('button', { name: t('common.delete') }).click();
    await confirm(page, t('common.delete'));
    await expect(dialog(page).getByText(t('settings.bank_in_use_statements', { count: 1 }))).toBeVisible();
    await expect(dialog(page).getByText(t('settings.bank_open_invoices', { count: 1 }))).toHaveCount(0);

    await dialog(page).getByRole('link', { name: t('settings.bank_open_statements', { count: 1 }) }).click();
    await expect(page).toHaveURL(/statement-files\?filter=/);
    await expect(listRow(page, number).first()).toBeVisible();
    await expect(listRow(page, 'B-')).toHaveCount(0);
    await openRow(page, number);
    await dialog(page).getByRole('button', { name: t('statement_files.delete') }).click();
    await confirm(page, t('statement_files.delete'));
    await toastShown(page, t('statement_files.deleted'));

    await page.goto(`/sp/${SP}/settings?tab=bank`);
    await accountRow(page, account).getByRole('button', { name: t('common.delete') }).click();
    await confirm(page, t('common.delete'));
    await toastShown(page, t('settings.bank_deleted'));
    await expect(accountRow(page, account)).toHaveCount(0);
  });

  test('an issued invoice keeps it: it opens the invoice, and the account can be marked inactive there and then', async ({ page, t }) => {
    const number = digitsOf(freshAccount());
    await page.goto(`/sp/${SP}/settings?tab=bank`);
    await api(page, 'POST', `/sp/${SP}/bank-accounts`, { kind: 'DOMESTIC', bank_name: 'Probna banka', account_number: number, currency: 'BAM', is_default: true });
    const cents = uniqCents();
    const invoice = await issueInvoice(page, t, SP, cents, `Usluga ${uniq()}`);

    const refuse = async () => {
      await page.goto(`/sp/${SP}/settings?tab=bank`);
      await accountRow(page, number).getByRole('button', { name: t('common.delete') }).click();
      await confirm(page, t('common.delete'));
      await expect(dialog(page).getByText(t('settings.bank_in_use_invoices', { count: 1 }))).toBeVisible();
    };
    await refuse();
    await dialog(page).getByRole('link', { name: t('settings.bank_open_invoices', { count: 1 }) }).click();
    await expect(page).toHaveURL(/invoices\?filter=/);
    await expect(listRow(page, invoice.number)).toHaveCount(1);
    if (!isPhone(page)) await expect(page.locator('main').getByText(`Probna banka · ${number} · BAM`)).toBeVisible();

    await refuse();
    await dialog(page).getByRole('button', { name: t('settings.bank_deactivate') }).click();
    await toastShown(page, t('settings.bank_deactivated'));
    await expect(accountRow(page, number).getByText(t('settings.bank_inactive'))).toBeVisible();
  });
});

test.describe('remembered answers @phone @en', () => {
  test('are not in the menu, open from the settings and read as a sentence', async ({ page, t }) => {
    const payer = `Platilac ${uniq()} d.o.o.`;
    await uploadStatement(page, SP, freshAccount(), `R-${uniq()}`, payer);
    const { items } = await api<{ items: { id: string; version: number }[] }>(page, 'POST', `/sp/${SP}/transactions/query`, { first: 5, filter: { and: [{ counterparty: { eq: payer } }] } });
    await api(page, 'POST', `/sp/${SP}/transactions/${items[0]!.id}/decide`, { action: 'CHOOSE', class: 'INCOME_NO_INVOICE', remember: true, expected_version: items[0]!.version });

    await page.goto(`/sp/${SP}/settings?tab=automation`);
    if (isPhone(page)) await page.getByRole('button', { name: t('nav.more') }).click();
    await expect(page.locator('a[href*="/income-book"]').first()).toBeVisible();
    await expect(page.locator('nav a[href*="/rules"], aside a[href*="/rules"], [role="dialog"] a[href*="/rules"]')).toHaveCount(0);
    if (isPhone(page)) await page.keyboard.press('Escape');

    await page.getByRole('link', { name: t('rules.open') }).click();
    await expect(page).toHaveURL(/\/rules/);
    await expect(page.getByText(t('rules.about'))).toBeVisible();
    const row = listRow(page, /platilac/i).first();
    await expect(row.getByText(t('rules.when.IN'))).toBeVisible();
    await expect(row.getByText(t('line_class.INCOME_NO_INVOICE'))).toBeVisible();
    await row.click();
    await expect(dialog(page).getByText(t('rules.sentence.IN'))).toBeVisible();
  });
});

test.describe('the entrepreneur and the remembered answers @phone', () => {
  test.use(as('sp'));
  test('has no link to them, and the address leads back to the settings', async ({ page, t }) => {
    await page.goto(`/sp/${SP1}/settings?tab=automation`);
    await expect(page.getByText(t('settings.auto_apply_title'))).toBeVisible();
    await expect(page.locator('a[href*="/rules"]')).toHaveCount(0);
    await page.goto(`/sp/${SP1}/rules`);
    await expect(page).toHaveURL(new RegExp(`/sp/${SP1}/settings`));
    // Bank accounts stay read-only for the entrepreneur.
    await page.goto(`/sp/${SP1}/settings?tab=bank`);
    await expect(page.getByText(t('settings.restricted_hint'))).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: t('common.delete') })).toHaveCount(0);
  });
});
