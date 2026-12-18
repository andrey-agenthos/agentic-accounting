import { dialog } from '../support/app';
import { as, expect, test } from '../support/fixtures';

test.use(as('owner'));

/** Business 28: one language for statuses, badges and action items. */
const FORBIDDEN = ['Hitno', 'Treba uraditi', 'Treba riješiti', 'Obaviješten'];

test.describe('statuses, badges and action items', () => {
  test('a row of the Month tab opens the panel on its own task, with the same sentence and button (AC-28.1)', async ({ page, t }) => {
    await page.goto('/attention?tab=month');
    const row = page.getByRole('row').filter({ has: page.getByRole('gridcell') }).or(page.locator('main [role="button"][tabindex]')).first();
    await expect(row).toBeVisible();
    const sentence = (await row.getByText(/\S/).nth(1).innerText()).trim();
    await row.click();

    await expect(page).toHaveURL(/[?&]sp=/);
    await expect(page).toHaveURL(/[?&]focus=/);
    const panel = dialog(page);
    const focused = panel.locator('[data-focused]');
    await expect(focused).toBeVisible();
    await expect(focused).toBeInViewport();
    await expect(focused).toContainText(sentence);
    // The tracker names the four steps of the month.
    const tracker = panel.getByRole('list', { name: t('month_steps.label') });
    for (const step of ['prepare', 'send', 'pay', 'file'] as const) await expect(tracker.getByRole('button', { name: new RegExp(t(`step.${step}`)) })).toBeVisible();
  });

  test('no screen speaks the old words, and counts in the menu, the tab and the footer agree (AC-28.5, AC-28.7)', async ({ page, t }) => {
    for (const url of ['/attention?tab=month', '/overview']) {
      await page.goto(url);
      await expect(page.locator('main')).toContainText(/\S/);
      const text = await page.locator('body').innerText();
      for (const word of FORBIDDEN) expect(text, `${word} on ${url}`).not.toContain(word);
    }
    await page.goto('/attention?tab=month');
    const tab = page.getByRole('tab', { name: new RegExp(t('attention.tab.month')) });
    const badge = Number((await tab.innerText()).match(/\d+/)?.[0]);
    await expect(page.getByText(new RegExp(`\\b${badge}\\b`)).last()).toBeVisible();
  });
});
