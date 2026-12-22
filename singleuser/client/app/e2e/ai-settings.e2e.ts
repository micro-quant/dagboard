// Settings → AI on the release, with the fake account (fakeAccount, account.ts), signed in
// by email in Settings → Account: AI credits listed before the own key, a key and its model saved,
// then the credits, with the rate card's models, and back to the key, whose model is kept. The
// rate card and the plans' titles are the paid side's, which a release of the open-source tree
// doesn't have.
import { planModels } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { expect, test } from './fixtures.ts';
import { aiSourcePart, KEY } from './helpers.ts';
import { releasePaid } from './paid.ts';

const EMAIL = 'ada@example.com';
const PASSWORD = 'a password of ada';

test("keeps the key's model through a switch to AI credits, whose models are the plan's on the rate card", async ({ newContext, fakeAccount }) => {
  const { rateCard, planTitles } = await releasePaid();
  test.skip(rateCard.models.length === 0, 'the release has no rate card, so no plan offers a model for AI credits');
  const models = planModels('pro', rateCard);
  fakeAccount.user(EMAIL, PASSWORD);
  const context = await newContext();
  await fakeAccount.offer(context);
  const page = await context.newPage();
  await page.goto('/~');

  // Signed in, in Settings → Account
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await sections.getByRole('button', { name: /^Account/ }).click();
  const section = page.getByTestId('settings-section');
  await section.getByLabel('Email').fill(EMAIL);
  await section.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await section.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(section).toContainText(`Signed in as ${EMAIL}`);

  // The credits first, in use, with no key
  await sections.getByRole('button', { name: /^AI/ }).click();
  const part = aiSourcePart(page);
  const credits = part.getByRole('radio', { name: 'AI credits' });
  const key = part.getByRole('radio', { name: 'Own key' });
  await expect(part.getByRole('radio')).toHaveCount(2);
  await expect(part.locator('input[type="radio"]').first()).toHaveAttribute('value', 'credits');
  await expect(credits).toBeChecked();
  await expect(part).toContainText(`${planTitles.pro ?? 'pro'} plan · 100 credits left`);
  const model = part.getByRole('combobox', { name: 'Model', exact: true });

  // A key and its model
  await key.check();
  await model.click();
  await page.getByRole('option', { name: 'Claude Sonnet 5.5' }).click();
  await part.locator('input[type="password"]').fill(KEY);
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part.getByTestId('ai-in-use')).toHaveText('In use: Claude Sonnet 5.5 · Own key');

  // The credits, with the plan's models and their rates
  await credits.check();
  await expect(model).toHaveValue('Claude Opus 5.5');
  await model.click();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(models.length);
  for (const [index, { title }] of models.entries()) {
    await expect(options.nth(index)).toContainText(title);
    await expect(options.nth(index)).toContainText(/in, .* out/);
  }
  await options.filter({ hasText: 'Claude Haiku 5.5' }).click();
  await expect(model).toHaveValue('Claude Haiku 5.5');
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part.getByTestId('ai-in-use')).toHaveText('In use: Claude Haiku 5.5 · AI credits · 100 credits left');

  // Back to the key, whose model is kept, and the key with it
  await key.check();
  await expect(model).toHaveValue('Claude Sonnet 5.5');
  await expect(part.locator('input[type="password"]')).toHaveAttribute('placeholder', 'Key set. Paste a new one to replace it.');
});
