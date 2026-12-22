import { dialog, openRow, pick, search, spId, toastShown } from '../support/app';
import { as, expect, test, uniq, uniqJib } from '../support/fixtures';

const SP = spId(5);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.describe('customer type and country @phone @en', () => {
  test.use(as('accountant'));

  test('a customer saved as foreign by mistake becomes a domestic company', async ({ page, t }) => {
    const name = `Greskom strani ${uniq()}`;
    await page.goto(`/sp/${SP}/customers?new=true`);
    const d = dialog(page);
    await d.getByLabel(t('customer_form.name'), { exact: true }).fill(name);
    await d.getByLabel(t('customer_form.address'), { exact: true }).fill('Vidovdanska 5');
    await d.getByLabel(t('customer_form.city'), { exact: true }).fill('Banja Luka');

    // Foreign empties the country; a domestic type stays available and brings BA back.
    await d.getByRole('radio', { name: t('customer_type.FOREIGN') }).check();
    await expect(d.getByLabel(t('customer_form.country'), { exact: true })).toHaveText(t('customer_form.country_ph'));
    await d.getByRole('button', { name: t('common.save') }).click();
    await expect(d.getByLabel(t('customer_form.country'), { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await d.getByLabel(t('customer_form.country'), { exact: true }).click();
    await page.getByPlaceholder(t('common.search')).last().fill('RS');
    await page.getByRole('option', { name: /RS$/ }).first().click();
    await d.getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('customers.saved'));

    await page.goto(`/sp/${SP}/customers`);
    await search(page, name);
    await openRow(page, name);
    await dialog(page).getByRole('button', { name: t('common.edit') }).click();
    const e = dialog(page);
    await expect(e.getByRole('radio', { name: t('customer_type.FOREIGN') })).toBeChecked();
    await e.getByRole('radio', { name: t('customer_type.DOMESTIC_COMPANY') }).check();
    await expect(e.getByLabel(t('customer_form.country'), { exact: true })).toHaveText(/Bosn/);
    await e.getByLabel(t('customer_form.tax_id'), { exact: true }).fill(uniqJib());
    const [put] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'PUT'), e.getByRole('button', { name: t('common.save') }).click()]);
    expect(await put.json()).toMatchObject({ type: 'DOMESTIC_COMPANY', country: 'BA', default_currency: 'BAM', document_language: 'ba', number_format: 'BA' });
  });

  test('an uploaded invoice adds its new customer, and a missing field is shown', async ({ page, t }) => {
    const id = uniq();
    const fields = { number: `U-${id}`, issued_at: '2026-11-03', due_at: '2026-11-18', counterparty_name: `Novi kupac ${id}`, counterparty_tax_id: uniqJib(), counterparty_address: 'Vidovdanska 5', currency: 'BAM', total: '120.00' };
    await page.goto(`/sp/${SP}/documents?new=true`);
    await dialog(page).getByRole('radio', { name: t('documents.kind.ISSUED_INVOICE') }).check();
    await dialog(page).locator('input[type="file"]').setInputFiles({ name: `f-${id}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`%FAKE-OCR${JSON.stringify({ fields })}`)]) });
    await dialog(page).getByRole('button', { name: t('documents.scan.submit', { cost: 1 }) }).click();
    await toastShown(page, t('documents.scan.started', { credits: 1 }));
    await openRow(page, `f-${id}.png`);
    const s = dialog(page);
    await expect(s.getByText(t('documents.review.customer_new_hint'))).toBeVisible();

    // The scan gave no city: the button says so and brings the field into view instead of doing nothing.
    await s.getByRole('button', { name: t('documents.review.confirm') }).click();
    await toastShown(page, t('documents.review.check_fields'));
    const city = s.getByLabel(t('customer_form.city'), { exact: true });
    await expect(city).toBeInViewport();
    await expect(city).toBeFocused();
    await page.screenshot({ path: `test-results/review-${test.info().project.name}.png` });

    // The type can be switched there and back.
    await pick(s, page, t('customer_form.kind'), t('customer_type.FOREIGN'));
    await pick(s, page, t('customer_form.kind'), t('customer_type.DOMESTIC_COMPANY'));
    await expect(s.getByLabel(t('customer_form.country'), { exact: true })).toHaveText(/Bosn/);
    await city.fill('Banja Luka');
    await s.getByRole('button', { name: t('documents.review.confirm') }).click();
    await toastShown(page, t('documents.review.confirmed'));
    await page.goto(`/sp/${SP}/customers?q=${id}`);
    await expect(page.getByText(`Novi kupac ${id}`).first()).toBeVisible();
  });

  test('numbers the scan did not read are typed in, and the invoice is saved with them', async ({ page, t }) => {
    const id = uniq();
    const jib = uniqJib();
    const fields = { issued_at: '2026-11-03', due_at: '2026-11-18', counterparty_name: `Rucni broj ${id}`, counterparty_address: 'Vidovdanska 5, 78000 Banja Luka', currency: 'BAM', total: '120.00' };
    await page.goto(`/sp/${SP}/documents?new=true`);
    await dialog(page).getByRole('radio', { name: t('documents.kind.ISSUED_INVOICE') }).check();
    await dialog(page).locator('input[type="file"]').setInputFiles({ name: `n-${id}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`%FAKE-OCR${JSON.stringify({ fields })}`)]) });
    await dialog(page).getByRole('button', { name: t('documents.scan.submit', { cost: 1 }) }).click();
    await toastShown(page, t('documents.scan.started', { credits: 1 }));
    await openRow(page, `n-${id}.png`);
    const s = dialog(page);
    const number = s.getByLabel(t('documents.review.number'), { exact: true });
    const taxId = s.getByLabel(t('documents.review.tax_id'), { exact: true });
    const confirm = s.getByRole('button', { name: t('documents.review.confirm') });

    // Each field is refused while empty, and typing into it clears the mark.
    await confirm.click();
    await expect(number).toHaveAttribute('aria-invalid', 'true');
    await number.pressSequentially(`R-${id}`);
    await expect(number).not.toHaveAttribute('aria-invalid', 'true');
    await confirm.click();
    await expect(taxId).toHaveAttribute('aria-invalid', 'true');
    await taxId.pressSequentially(jib);
    await expect(taxId).not.toHaveAttribute('aria-invalid', 'true');

    const [created, confirmed] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/customers')),
      page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/confirm')),
      confirm.click(),
    ]);
    expect(created.postDataJSON()).toMatchObject({ tax_id: jib, city: 'Banja Luka' });
    expect(confirmed.postDataJSON()).toMatchObject({ number: `R-${id}`, counterparty_tax_id: jib });
    await toastShown(page, t('documents.review.confirmed'));
  });
});
