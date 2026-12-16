import { createT } from '@sp/messages';
import { SEED_PASSWORD, USERS } from '../support/env';
import { expect, mailMatch, signIn, test, uniq } from '../support/fixtures';

test.describe('sign in @phone @en', () => {
  test('wrong password shows an error and stays on the form', async ({ page, t }) => {
    await signIn(page, t, USERS.owner, 'not-the-password-1');
    await expect(page.getByText(t('errors.INVALID_CREDENTIALS'))).toBeVisible();
    await expect(page.getByLabel(t('login.password'), { exact: true })).toBeVisible();
  });

  test('empty form shows required errors', async ({ page, t }) => {
    await page.goto('/');
    await page.getByRole('button', { name: t('login.submit') }).click();
    await expect(page.getByText(t('common.required')).first()).toBeVisible();
  });

});

test.describe('session @en', () => {
  test('sign in, switch language, sign out', async ({ page, t, lang }) => {
    await signIn(page, t, USERS.accountant, SEED_PASSWORD);
    await expect(page.getByLabel(t('login.password'), { exact: true })).toHaveCount(0);
    // The language menu switches the UI and keeps the choice after a reload.
    const other = lang === 'en' ? 'ba' : 'en';
    const tOther = createT(other);
    await page.getByRole('button', { name: t('nav.account') }).click();
    await page.getByRole('menuitemcheckbox', { name: t(`shell.language_${other}` as const) }).click();
    await expect(page.getByRole('button', { name: tOther('nav.account') })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: tOther('nav.account') })).toBeVisible();
    await page.getByRole('button', { name: tOther('nav.account') }).click();
    await page.getByRole('menuitemcheckbox', { name: tOther(`shell.language_${lang}` as const) }).click();

    await page.getByRole('button', { name: t('nav.account') }).click();
    await page.getByRole('menuitem', { name: t('shell.sign_out') }).click();
    await expect(page.getByLabel(t('login.password'), { exact: true })).toBeVisible();
    // The session is gone: a protected page goes back to the login form.
    await page.goto('/overview');
    await expect(page.getByLabel(t('login.password'), { exact: true })).toBeVisible();
  });
});

test.describe('sign-up', () => {
  test('sign-up, email code, firm wizard, invitation accepted @en', async ({ page, t, lang, browser }) => {
    const id = uniq();
    const email = `owner-${id}@e2e.test`;
    await page.goto('/signup');
    await page.getByLabel(t('signup.first_name'), { exact: true }).fill('Ana');
    await page.getByLabel(t('signup.last_name'), { exact: true }).fill('Test');
    await page.getByLabel(t('signup.email')).fill(email);
    await page.getByLabel(t('signup.username')).fill(`ana${id}`);
    await expect(page.getByText(t('signup.username_available'))).toBeVisible();
    await page.getByLabel(t('signup.password'), { exact: true }).fill('Vrlo-Jaka-Lozinka-2026');

    // Terms are required.
    await page.getByRole('button', { name: t('signup.submit') }).click();
    await expect(page.getByText(t('signup.err_terms'))).toBeVisible();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: t('signup.submit') }).click();

    await expect(page).toHaveURL(/\/verify/);
    // A wrong code is refused, the right one from the mail is accepted.
    const code = await mailMatch(email, /\b(\d{6})\b/);
    const wrong = code === '000000' ? '111111' : '000000';
    const firstBox = page.getByLabel(`${t('verify.code_label')} 1/6`);
    await firstBox.click();
    await page.keyboard.type(wrong);
    await expect(page.locator('input[aria-invalid="true"]').first()).toBeVisible();
    await firstBox.click();
    for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace');
    await firstBox.click();
    await page.keyboard.type(code);

    await expect(page).toHaveURL(/\/onboarding/);
    // Step 1: firm.
    await page.getByRole('button', { name: t('onboarding.next') }).click();
    await expect(page.getByText(t('common.required')).first()).toBeVisible();
    await page.getByLabel(t('onboarding.firm.name')).fill(`Biro ${id}`);
    await page.getByLabel(t('onboarding.firm.address')).fill('Kralja Petra 1');
    await page.getByLabel(t('onboarding.firm.city')).fill('Banja Luka');
    await page.getByLabel(t('onboarding.firm.municipality')).fill('Banja Luka');
    await page.getByLabel(t('onboarding.firm.phone')).fill('+387 65 123 456');
    await page.getByRole('button', { name: t('onboarding.next') }).click();
    await expect(page).toHaveURL(/step=2/);
    await expect(page.getByLabel(t('onboarding.email.alias'))).toBeVisible();

    // Step 2: email import alias (prefilled), go back and forward keeps the firm.
    await page.getByRole('button', { name: t('onboarding.back') }).click();
    await expect(page.getByLabel(t('onboarding.firm.name'))).toHaveValue(`Biro ${id}`);
    await page.getByRole('button', { name: t('onboarding.next') }).click();
    await expect(page.getByLabel(t('onboarding.email.alias'))).toBeVisible();
    await page.getByLabel(t('onboarding.email.alias')).fill(`biro${id}`);
    await page.getByRole('button', { name: t('onboarding.next') }).click();
    await expect(page).toHaveURL(/step=3/);

    // Step 3: invite an accountant, then finish.
    const invitee = `acc-${id}@e2e.test`;
    await page.getByLabel(t('invite_form.email')).fill(invitee);
    await page.getByRole('button', { name: t('invite_form.submit') }).click();
    await expect(page.getByText(invitee)).toBeVisible();
    const inviteLink = await mailMatch(invitee, /(https?:\/\/\S+invite\S+)/);
    await page.getByRole('button', { name: t('onboarding.finish') }).click();

    await expect(page).not.toHaveURL(/onboarding|verify|signup/);
    await expect(page.locator('main').first()).toBeVisible();
    await page.reload();
    await expect(page).not.toHaveURL(/onboarding/);

    // The invited accountant accepts with a new account and lands in the new firm.
    const invited = await browser.newContext({ baseURL: page.url() });
    const p2 = await invited.newPage();
    await p2.addInitScript((l) => window.localStorage.setItem('sp.locale', l), lang);
    await p2.goto(new URL(inviteLink).pathname + new URL(inviteLink).search);
    await expect(p2.getByLabel(t('login.email'))).toHaveValue(invitee);
    await p2.getByLabel(t('invite.name')).fill('Pozvani Računovođa');
    await p2.getByLabel(t('invite.password'), { exact: true }).fill('Druga-Jaka-Lozinka-2026');
    await p2.getByRole('button', { name: t('invite.accept_new') }).click();
    await expect(p2.getByRole('button', { name: t('nav.account') })).toBeVisible();
    await expect(p2.getByText(`Biro ${id}`).first()).toBeVisible();
    // The link is single-use.
    const p3 = await (await browser.newContext()).newPage();
    await p3.addInitScript((l) => window.localStorage.setItem('sp.locale', l), lang);
    await p3.goto(`${new URL(page.url()).origin}${new URL(inviteLink).pathname}${new URL(inviteLink).search}`);
    await expect(p3.getByText(t('invite.invalid_title'))).toBeVisible();
    await invited.close();
  });

  test('taken username and bad email are refused', async ({ page, t }) => {
    await page.goto('/signup');
    await page.getByLabel(t('signup.username')).fill('owner');
    await page.getByLabel(t('signup.email')).fill('not-an-email');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: t('signup.submit') }).click();
    await expect(page).toHaveURL(/\/signup/);
    await expect(page.locator('[role="alert"], .text-danger').first()).toBeVisible();
  });
});
