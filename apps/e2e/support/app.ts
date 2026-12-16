import type { Locator, Page } from '@playwright/test';
import type { TFunction } from '@sp/messages';
import { expect } from './fixtures';

/** Seeded SP ids (packages/db/src/seed/dev.ts devSpId). SP 1 is the SP user's own. */
export const spId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const SP1 = spId(1);

/** The open dialog or sheet (the topmost one). */
export const dialog = (page: Page): Locator => page.getByRole('dialog').last();

/** The list's search box (ListView toolbar). */
export const listSearch = (page: Page): Locator => page.locator('main').getByRole('textbox').first();

export async function search(page: Page, text: string): Promise<void> {
  await listSearch(page).fill(text);
  // The list follows the search through the URL (?q=).
  await expect(page).toHaveURL(/[?&]q=/);
}

/** Opens a list row (desktop grid row or phone card) by text in it. */
/** A list row (desktop grid) or card (phone) containing the text. */
export function listRow(page: Page, text: string | RegExp): Locator {
  return page.getByRole('row').filter({ hasText: text }).or(page.locator('main [role="button"][tabindex]').filter({ hasText: text }));
}

export async function openRow(page: Page, text: string | RegExp): Promise<void> {
  await listRow(page, text).first().click();
}

/** Opens the first data row of the list (after a search narrowed it down). */
export async function openFirstRow(page: Page): Promise<void> {
  const row = isPhone(page)
    ? page.locator('main [role="button"][tabindex]').first()
    : page.getByRole('row').filter({ has: page.getByRole('gridcell') }).first();
  await row.click();
}

/** Confirms the open confirmation dialog with the given button label. */
export async function confirm(page: Page, label: string): Promise<void> {
  const box = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
  await box.getByRole('button', { name: label, exact: true }).click();
}

export async function toastShown(page: Page, text: string): Promise<void> {
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
}

/** Picks an option of a @sp/ui Select (a Radix select) reached by its label. */
export async function pick(scope: Page | Locator, page: Page, label: string, option: string): Promise<void> {
  await scope.getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

export type T = TFunction;
