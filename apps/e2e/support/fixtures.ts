import { test as base, expect, type Page } from '@playwright/test';
import { createT, type Locale, type TFunction } from '@sp/messages';
import { readFileSync } from 'node:fs';
import { API_LOG, type Role } from './env';

export const authFile = (role: Role) => new URL(`../.auth/${role}.json`, import.meta.url).pathname;

type Options = { lang: Locale };
type Fixtures = {
  /** The message catalog of the project's language: tests find UI text by message key, never by a literal. */
  t: TFunction;
  /** Collects uncaught page errors and failed API calls (5xx); the test fails if any happened. */
  pageErrors: string[];
};

export const test = base.extend<Options & Fixtures>({
  lang: ['ba', { option: true }],
  t: async ({ lang }, use) => use(createT(lang)),
  page: async ({ page, lang }, use) => {
    // The project's language on the page's first load (a saved session carries the language of the setup run); a test
    // that switches the language keeps its choice across reloads, as the tab's sessionStorage remembers it was set.
    await page.addInitScript((l) => {
      if (window.sessionStorage.getItem('e2e.locale')) return;
      window.sessionStorage.setItem('e2e.locale', l);
      window.localStorage.setItem('sp.locale', l);
    }, lang);
    await use(page);
  },
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      // React and the router report render failures here; a failed request (4xx a test provokes) is not an error.
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(`console: ${m.text().slice(0, 500)}`);
      });
      page.on('response', (r) => {
        if (r.url().includes('/api/') && r.status() >= 500) errors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      });
      await use(errors);
      expect(errors, 'uncaught errors or 5xx responses during the test').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Signs in the given role in a fresh context (the spec's own storage state is replaced). */
export function as(role: Role) {
  return { storageState: authFile(role) };
}

/** The newest mail to `to` printed by the log email driver, as its text. */
export function lastMail(to: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const log = readFileSync(API_LOG, 'utf8').replace(/\u001b\[[0-9;]*m/g, '');
  const marker = `to=${to} `;
  const at = log.lastIndexOf(marker);
  if (at < 0) return undefined;
  // A mail runs until the next log line of the API (they start with a pino/Nest prefix) or the end.
  const rest = log.slice(at);
  const end = rest.slice(1).search(/\n(\[Nest\]|\{"level")/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** Waits until a mail to `to` matching `pattern` appears and returns the first capture group. */
export async function mailMatch(to: string, pattern: RegExp, timeoutMs = 10_000): Promise<string> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const m = lastMail(to)?.match(pattern);
    if (m) return m[1] ?? m[0];
    if (Date.now() > until) throw new Error(`no mail to ${to} matching ${pattern}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Unique suffix for records a test creates, so reruns against the same database do not collide. */
export const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

export async function signIn(page: Page, t: TFunction, email: string, password: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel(t('login.email')).fill(email);
  await page.getByLabel(t('login.password'), { exact: true }).fill(password);
  await page.getByRole('button', { name: t('login.submit') }).click();
}

/** A 13-digit JIB-shaped number unique enough for one run. */
export const uniqJib = () => `44${String(Date.now()).slice(-8)}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;
