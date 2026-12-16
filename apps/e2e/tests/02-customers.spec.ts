import { confirm, dialog, openRow, pick, search, SP1, toastShown } from '../support/app';
import { as, expect, test, uniq, uniqJib } from '../support/fixtures';

test.use(as('accountant'));

test.describe('customers @phone @en', () => {
  test('create, find, edit, archive and delete a customer', async ({ page, t }) => {
    const id = uniq();
    const name = `Kupac ${id} d.o.o.`;
    const jib = uniqJib();
    await page.goto(`/sp/${SP1}/customers`);
    await page.getByRole('button', { name: t('customers.new') }).click();
    await expect(page).toHaveURL(/new=/);
    const d = dialog(page);

    // Required name, then a bad email is refused.
    await d.getByRole('button', { name: t('common.save') }).click();
    await expect(d.getByRole('alert').first()).toBeVisible();
    await d.getByLabel(t('customer_form.name'), { exact: true }).fill(name);
    await d.getByLabel(t('customer_form.email'), { exact: true }).fill('nije-email');
    await d.getByRole('button', { name: t('common.save') }).click();
    await expect(d.getByLabel(t('customer_form.email'), { exact: true })).toHaveAttribute('aria-invalid', 'true');

    await d.getByLabel(t('customer_form.email'), { exact: true }).fill(`kupac${id}@e2e.test`);
    await d.getByLabel(t('customer_form.tax_id'), { exact: true }).fill(jib);
    await d.getByLabel(t('customer_form.city'), { exact: true }).fill('Banja Luka');
    await d.getByLabel(t('customer_form.address'), { exact: true }).fill('Bulevar 1');
    await pick(d, page, t('customer_form.currency'), 'EUR');
    await d.getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('customers.saved'));
    await expect(page).not.toHaveURL(/new=/);

    await search(page, id);
    await expect(page.getByText(name).first()).toBeVisible();
    await openRow(page, name);
    await expect(page).toHaveURL(/item=/);
    const sheet = dialog(page);
    await expect(sheet.getByText(`kupac${id}@e2e.test`)).toBeVisible();
    await expect(sheet.getByText('Banja Luka').first()).toBeVisible();

    // Edit keeps every other field.
    await sheet.getByRole('button', { name: t('common.edit') }).click();
    await expect(page).toHaveURL(/edit=/);
    const e = dialog(page);
    await expect(e.getByLabel(t('customer_form.name'), { exact: true })).toHaveValue(name);
    await e.getByLabel(t('customer_form.phone'), { exact: true }).fill('+387 51 111 222');
    await e.getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('customers.saved'));
    await expect(dialog(page).getByText('+387 51 111 222')).toBeVisible();
    await expect(dialog(page).getByText(`kupac${id}@e2e.test`)).toBeVisible();

    // A second customer with the same name asks before saving a duplicate.
    await page.goto(`/sp/${SP1}/customers?new=true`);
    await dialog(page).getByLabel(t('customer_form.name'), { exact: true }).fill(name);
    await dialog(page).getByLabel(t('customer_form.tax_id'), { exact: true }).fill(jib);
    await dialog(page).getByLabel(t('customer_form.city'), { exact: true }).fill('Banja Luka');
    await dialog(page).getByLabel(t('customer_form.address'), { exact: true }).fill('Bulevar 1');
    await dialog(page).getByRole('button', { name: t('common.save') }).click();
    await expect(dialog(page).getByText(t('customer_form.duplicate_title'))).toBeVisible();
    await dialog(page).getByRole('button', { name: t('common.cancel') }).click();

    // Archive, then delete.
    await page.goto(`/sp/${SP1}/customers`);
    await search(page, id);
    await openRow(page, name);
    await dialog(page).getByRole('button', { name: t('customers.archive') }).click();
    await confirm(page, t('customers.archive'));
    await toastShown(page, t('customers.archived'));
    await dialog(page).getByRole('button', { name: t('customers.delete') }).click();
    await confirm(page, t('customers.delete'));
    await toastShown(page, t('customers.deleted'));
    await page.goto(`/sp/${SP1}/customers?q=${id}`);
    await expect(page.getByText(name)).toHaveCount(0);
  });
});

test.describe('customers as the SP user', () => {
  test.use(as('sp'));
  test('the SP user sees their own customers and can add one', async ({ page, t }) => {
    const name = `SP kupac ${uniq()}`;
    await page.goto(`/sp/${SP1}/customers?new=true`);
    // A private person needs only a name.
    await dialog(page).getByRole('radio', { name: t('customer_type.DOMESTIC_PERSON') }).check();
    await dialog(page).getByLabel(t('customer_form.name'), { exact: true }).fill(name);
    await dialog(page).getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('customers.saved'));
    await page.goto(`/sp/${SP1}/customers`);
    await search(page, name);
    await expect(page.getByText(name).first()).toBeVisible();
  });
});
