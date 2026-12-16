import { dialog, openRow, SP1, toastShown } from '../support/app';
import { WEB_URL } from '../support/env';
import { as, expect, test, uniq } from '../support/fixtures';

test.use(as('owner'));

test.describe('corrections', () => {
  test('a disposal of a fixed asset is undone, and the asset is active again', async ({ page, t }) => {
    const name = `Kombi ${uniq()}`;
    const made = await page.request.post(`/api/sp/${SP1}/books/kss/assets`, {
      headers: { origin: WEB_URL }, data: { name, acquired_on: '2026-02-10', value: '6000', useful_life_years: 5 },
    });
    expect(made.status()).toBe(200);
    const asset = await made.json();
    const sold = await page.request.post(`/api/sp/${SP1}/books/kss/assets/${asset.id}/dispose`, {
      headers: { origin: WEB_URL }, data: { disposed_on: '2026-06-30', sale_value: '5000', expected_version: asset.version },
    });
    expect(sold.status()).toBe(200);

    await page.goto(`/sp/${SP1}/assets-book?tab=assets&item=${asset.id}`);
    const sheet = dialog(page);
    await expect(sheet.getByText(name).first()).toBeVisible();
    await sheet.getByRole('button', { name: t('kss.undispose') }).click();
    await dialog(page).getByRole('button', { name: t('kss.undispose') }).click();
    await toastShown(page, t('kss.undisposed'));
    await expect(dialog(page).getByRole('button', { name: t('kss.dispose') })).toBeVisible();
    await expect(dialog(page).getByText(t('kss.disposed_on'))).toHaveCount(0);
  });

  test('a fee entry is corrected in its dialog', async ({ page, t }) => {
    await page.goto(`/sp/${SP1}/settings?tab=fee`);
    await page.getByRole('button', { name: t('common.add') }).click();
    const add = dialog(page);
    await add.getByRole('button', { name: t('settings.fee_from') }).click();
    // The 1st of the month shown (the calendar's day buttons carry the day number as text).
    await page.locator('[data-radix-popper-content-wrapper] button').filter({ hasText: /^1$/ }).first().click();
    await add.getByLabel(t('settings.fee_amount'), { exact: true }).fill('71,30');
    await add.getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('common.saved'));
    const row = page.locator('main li').filter({ hasText: '71,30' }).first();
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: t('common.edit') }).click();
    const edit = dialog(page);
    await expect(edit.getByLabel(t('settings.fee_amount'), { exact: true })).toHaveValue('71,30');
    await edit.getByLabel(t('settings.fee_amount'), { exact: true }).fill('72,40');
    await edit.getByRole('button', { name: t('common.save') }).click();
    await toastShown(page, t('common.saved'));
    const fixed = page.locator('main li').filter({ hasText: '72,40' }).first();
    await expect(fixed).toBeVisible();
    await fixed.getByRole('button', { name: t('common.remove') }).click();
    await expect(page.locator('main li').filter({ hasText: '72,40' })).toHaveCount(0);
  });
});
