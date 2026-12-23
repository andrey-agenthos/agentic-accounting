import type { Page } from '@playwright/test';
import type { Role } from '../support/env';
import type { TFunction } from '@sp/messages';
import { as, expect, test } from '../support/fixtures';

/** First seeded SP (the SP user's own). */
export const SP1 = '00000000-0000-7000-8000-000000000001';

const FIRM_PAGES = ['/overview', '/monthly-obligations', '/attention', '/waiting-entrepreneur', '/waiting-statement', '/email-inbox', '/all-statements', '/entrepreneurs', '/calculators', '/notifications', '/email-run', '/account', '/settings/firm', '/settings/team', '/settings/bank', '/settings/email-import', '/settings/subscription', '/settings/advanced'];
const SP_PAGES = ['dashboard', 'review', 'invoices', 'statements', 'statement-files', 'customers', 'income-book', 'expenses', 'rules', 'contributions', 'income-tax', 'calculators', 'documents', 'forms', 'taxes', 'settings'];

/** Every page must render its own content: no "coming soon", no blank main area, no crash (pageErrors fixture). */
async function expectRendered(page: Page, t: TFunction): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(t('shell.coming_soon_body'))).toHaveCount(0);
  await expect(page.getByText('Something went wrong', { exact: false })).toHaveCount(0);
  const main = page.locator('main').first();
  await expect(main).toBeVisible();
  expect((await main.innerText()).trim().length, 'main area has content').toBeGreaterThan(0);
  // Phones: the page itself never scrolls sideways (wide tables scroll inside their own box).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'horizontal page overflow in px').toBeLessThanOrEqual(0);
}

const cases: { role: Role; pages: string[] }[] = [
  { role: 'owner', pages: [...FIRM_PAGES, ...SP_PAGES.map((s) => `/sp/${SP1}/${s}`)] },
  { role: 'accountant', pages: [...FIRM_PAGES.filter((p) => !p.startsWith('/settings/subscription')), ...SP_PAGES.map((s) => `/sp/${SP1}/${s}`)] },
  { role: 'sp', pages: SP_PAGES.filter((s) => s !== 'rules').map((s) => `/sp/${SP1}/${s}`).concat(['/account', '/notifications']) },
];

for (const { role, pages } of cases) {
  test.describe(`${role} pages render @phone @en`, () => {
    test.use(as(role));
    for (const path of pages) {
      test(path, async ({ page, t }) => {
        await page.goto(path);
        await expectRendered(page, t);
      });
    }
  });
}
