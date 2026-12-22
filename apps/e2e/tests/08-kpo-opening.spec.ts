import { dialog, spId } from '../support/app';
import { as, expect, test, uniq } from '../support/fixtures';

test.describe('KPO opening state', () => {
  test.use(as('owner'));

  test('two items are added one after the other without closing the dialog', async ({ page, t }) => {
    await page.goto(`/sp/${spId(5)}/receivables-book?opening=true`);
    const d = dialog(page);
    for (const n of ['A', 'B']) {
      const party = `Kpo ${n} ${uniq()}`;
      await d.getByLabel(t('kpo.opening_party'), { exact: true }).pressSequentially(party);
      await d.getByLabel(t('kpo.opening_document'), { exact: true }).pressSequentially(`${n}-1`);
      await d.getByLabel(t('kpo.opening_amount'), { exact: true }).pressSequentially('10,00');
      await d.getByLabel(t('kpo.opening_date'), { exact: true }).click();
      await page.getByRole('gridcell').getByRole('button').nth(8).click();
      await d.getByRole('button', { name: t('kpo.opening_save') }).click();
      await expect(d.getByText(party)).toBeVisible();
      await expect(d.getByLabel(t('kpo.opening_party'), { exact: true })).toHaveValue('');
    }
  });
});
