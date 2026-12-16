import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SEED_PASSWORD, USERS, type Role } from '../support/env';
import { authFile, expect, signIn, test } from '../support/fixtures';

// Signs in every seeded role once through the login form and keeps its session for the specs.
for (const role of Object.keys(USERS) as Role[]) {
  test(`sign in as ${role}`, async ({ page, t }) => {
    await signIn(page, t, USERS[role], SEED_PASSWORD);
    await expect(page).not.toHaveURL(/\/(login)?$/);
    await expect(page.getByLabel(t('login.password'), { exact: true })).toHaveCount(0);
    mkdirSync(dirname(authFile(role)), { recursive: true });
    await page.context().storageState({ path: authFile(role) });
  });
}
