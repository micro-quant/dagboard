// "Forgot password?", on the release built with the fake account (fakeAccount, account.ts):
// in Settings → Account and on the sign-in page's consent, it asks Firebase Auth for the
// password-reset email of the email typed, and says the same whether the account exists or not.
import type { Page } from '@playwright/test';
import { CONSENT_QUERY, CONSENT_VALUE } from '@microquant/contracts/account-oauth';
import { expect, test } from './fixtures.ts';

const EMAIL = 'ada@example.com';
const SENT = 'If an account exists for that email, a reset link is on its way.';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

// Opens Settings → Account from the home's sidebar, or its rail
async function openAccount(page: Page) {
  await page.goto('/~');
  const rail = page.getByTestId('sidebar-rail');
  await expect(rail.or(page.getByTestId('sidebar')).first()).toBeVisible();
  await ((await rail.isVisible()) ? rail : page.getByTestId('sidebar')).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Account/ }).click();
  return page.getByTestId('settings-section');
}

test('"Forgot password?" in Settings sends the reset email for the email typed, with the same notice for an unknown one', async ({ newContext, fakeAccount }) => {
  fakeAccount.user(EMAIL, 'a password of ada');
  const context = await newContext();
  await fakeAccount.offer(context);
  const section = await openAccount(await context.newPage());

  await section.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(section.getByTestId('account-error')).toHaveText('Type your email, then choose “Forgot password?” again.');
  expect(fakeAccount.resets).toEqual([]);

  await section.getByLabel('Email').fill(EMAIL);
  await section.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(section.getByTestId('account-notice')).toHaveText(SENT);
  await section.getByLabel('Email').fill('nobody@example.com');
  await section.getByRole('button', { name: 'Forgot password?' }).click();
  await expect.poll(() => fakeAccount.resets).toEqual([EMAIL, 'nobody@example.com']);
  await expect(section.getByTestId('account-notice')).toHaveText(SENT);
  await expect(section.getByTestId('account-error')).toHaveCount(0);
});

test('"Forgot password?" on the sign-in page\'s consent sends the reset email for the email typed, and keeps it', async ({ newContext, fakeAccount }) => {
  fakeAccount.user(EMAIL, 'a password of ada');
  // As Safari, in every browser: Firebase starts Google's script early there unless the page gives
  // its redirect resolver only to the redirect calls, and the fixtures refuse that request
  const context = await newContext({ userAgent: SAFARI });
  await fakeAccount.offer(context);
  const page = await context.newPage();
  await page.goto(`/account-sign-in.html?${new URLSearchParams({ [CONSENT_QUERY]: CONSENT_VALUE, client_id: 'client-1' })}`);
  await expect(page.getByRole('heading', { name: 'Sign in to dagboard.ai' })).toBeVisible();

  await page.getByRole('textbox', { name: 'Email' }).fill(EMAIL);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('status')).toHaveText(SENT);
  expect(fakeAccount.resets).toEqual([EMAIL]);
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue(EMAIL);
});
