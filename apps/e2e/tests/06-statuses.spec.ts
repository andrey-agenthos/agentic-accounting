import type { Page } from '@playwright/test';
import { dialog } from '../support/app';
import { as, expect, test } from '../support/fixtures';

test.use(as('owner'));

/** Business 28: one language for statuses, badges and action items. */
const FORBIDDEN = ['Hitno', 'Treba uraditi', 'Treba riješiti', 'Obaviješten'];

async function openFirstPanel(page: Page) {
  await page.goto('/attention?tab=month');
  const row = page.getByRole('row').filter({ has: page.getByRole('gridcell') }).or(page.locator('main [role="button"][tabindex]')).first();
  await expect(row).toBeVisible();
  // On phones tap the card's title: its middle can be the deadline badge, which keeps taps to itself.
  await ((page.viewportSize()?.width ?? 1280) >= 768 ? row : row.getByText(/\S/).first()).click();
  await expect(page).toHaveURL(/[?&]sp=/);
  await expect(dialog(page).locator('[data-step]').first()).toBeVisible();
}

test.describe('statuses, badges and action items', () => {
  test('a row of the Month tab opens the panel on its own task, with the same sentence and button (AC-28.1)', async ({ page, t }) => {
    await page.goto('/attention?tab=month');
    const row = page.getByRole('row').filter({ has: page.getByRole('gridcell') }).or(page.locator('main [role="button"][tabindex]')).first();
    await expect(row).toBeVisible();
    // Selection, Rok, Iznos, then what has to be done (business 28.13.4).
    const sentence = (await row.getByRole('gridcell').nth(3).innerText()).trim();
    expect(sentence).toMatch(/\p{L}{3}/u);
    await row.click();

    await expect(page).toHaveURL(/[?&]sp=/);
    await expect(page).toHaveURL(/[?&]focus=/);
    const panel = dialog(page);
    const focused = panel.locator('[data-focused]');
    await expect(focused).toBeVisible();
    await expect(focused).toBeInViewport();
    await expect(focused).toContainText(sentence);
    // The tracker names the four steps of the month.
    const tracker = panel.locator('ol:has([data-step])');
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
    // The tab is named by its month, "Novembar 2026" (business 28.13.6); the count follows the name.
    const tab = page.getByRole('tab', { name: /\p{L}+ 20\d\d/u });
    const badge = Number((await tab.innerText()).match(/(\d+)\s*$/)?.[1]);
    expect(badge).toBeGreaterThan(0);
    await expect(page.getByText(new RegExp(`\\b${badge}\\b`)).last()).toBeVisible();
  });
  test('the tracker is a numbered sequence with the month in a heading and a state line in words under every segment (AC-28.8)', async ({ page, t }) => {
    await openFirstPanel(page);
    const panel = dialog(page);
    const prefix = t('month_steps.heading', { month: '' }).trim();
    const tracker = panel.getByRole('list', { name: new RegExp(`^${prefix}`) });
    await expect(tracker).toBeVisible();
    await expect(panel.getByText(new RegExp(`^${prefix} \\S`))).toBeVisible();
    const keys = ['prepare', 'send', 'pay', 'file'] as const;
    const words = [
      t('month_step_hint.done'), t('month_step_hint.late_today'), t('month_step_hint.yours'), t('month_step_hint.due_today'), t('month_step_hint.nothing_owed'),
      t('month_step_hint.waiting_statement'), t('month_step_hint.waiting.prepare'), t('month_step_hint.waiting.pay'), t('month_step_hint.not_yet.prepare'),
      t('month_step_hint.not_yet.send'), t('month_step_hint.not_yet.pay'), t('month_step_hint.not_yet.file'),
      t('month_step_hint.late', { days: 3 }).replace(/\d+.*/, ''), t('month_step_hint.due', { days: 3 }).replace(/\d+.*/, ''),
    ];
    for (const [i, key] of keys.entries()) {
      const segment = tracker.locator(`[data-step="${key}"]`);
      await expect(segment).toBeVisible();
      const top = (await segment.locator(':scope > span').first().innerText()).replace(/\s+/g, ' ');
      expect(top, `number and label of ${key}`).toContain(`${i + 1} ${t(`step.${key}`)}`);
      const line = (await segment.locator(':scope > span').nth(1).innerText()).trim();
      expect(words.some((w) => line.startsWith(w)), `state line "${line}" of ${key}`).toBe(true);
      // The accessible name carries number, label, state line and the count (AC-28.10).
      await expect(segment).toHaveAccessibleName(new RegExp(`^${i + 1} ${t(`step.${key}`)}, `));
    }
    // The tracker and the month's tasks fit without scrolling at desktop height (R-28.18).
    if ((page.viewportSize()?.width ?? 0) >= 768) {
      const box = await panel.locator('[data-task]').last().boundingBox();
      if (box) expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
    }
  });

  test('a step explains itself: a tooltip on hover and focus, the tapped sentence under the tracker on phones (AC-28.9) @phone', async ({ page, t }) => {
    await openFirstPanel(page);
    const panel = dialog(page);
    const segment = panel.locator('[data-step="prepare"]');
    const sentence = new RegExp(`${t('step.prepare.description')}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if ((page.viewportSize()?.width ?? 1280) >= 768) {
      await segment.hover();
      await expect(page.getByRole('tooltip')).toContainText(sentence);
      await page.mouse.move(0, 0);
      await segment.focus();
      await expect(page.getByRole('tooltip')).toContainText(sentence);
    } else {
      const under = panel.getByTestId('month-step-description');
      await expect(under).toHaveText('');
      await segment.tap();
      await expect(under).toHaveText(sentence);
      await expect(under).toHaveAttribute('aria-live', 'polite');
      // The tap also scrolls to the step's tasks, when it has any.
      const group = panel.locator('[data-task]').first();
      if (await group.count()) await expect(group).toBeInViewport();
      // At 375 px the segments wrap two by two and no text is cut (AC-28.11).
      const a = await panel.locator('[data-step="prepare"]').boundingBox();
      const b = await panel.locator('[data-step="send"]').boundingBox();
      const c = await panel.locator('[data-step="pay"]').boundingBox();
      expect(Math.abs((a?.y ?? 0) - (b?.y ?? 1))).toBeLessThan(2);
      expect(c?.y ?? 0).toBeGreaterThan((a?.y ?? 0) + 20);
      for (const key of ['prepare', 'send', 'pay', 'file']) {
        const overflow = await panel.locator(`[data-step="${key}"]`).evaluate((el) => [...el.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 1));
        expect(overflow, `text of ${key} is cut`).toBe(false);
      }
    }
  });
});
