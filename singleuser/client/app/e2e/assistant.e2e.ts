// The assistant on the release, each in its own browser and a new, empty context: the
// AI key with a fake vendor, the home's prompt to the assistant's first request, and the
// welcome's suggestion in the prompt. The fixtures check that no request leaves the origin.
import type { Page, Route } from '@playwright/test';
import { ANSWER, fakeVendor, type Block } from './conversion.ts';
import { expect, OPENAI_VENDOR, test } from './fixtures.ts';
import { aiSourcePart, inIndexedDb, KEY, setUpKeyFromPanel } from './helpers.ts';

// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';

/**
 * Sets up the key in Settings → AI, from the assistant's panel on a new dagboard's page and the
 * panel's Set up AI card, with Remember on or off, and asks the assistant. The monoserver's worker
 * calls the vendor, and Playwright's WebKit routes no worker's requests, so there the call would
 * reach the real vendor: the key is only set.
 */
async function setKeyAndAsk(page: Page, browserName: string, remember: boolean) {
  const { keys } = await fakeVendor(page);
  await setUpKeyFromPanel(page, { remember });
  if (browserName === 'webkit') {
    return;
  }
  const question = page.getByRole('textbox', { name: 'Ask the assistant' });
  await question.fill('Say hello');
  await question.press('Enter');
  await expect(page.getByTestId('assistant-answer').getByText(ANSWER)).toBeVisible();
  expect(keys).toEqual([KEY]);
}

/** The key in sessionStorage and in localStorage, once the form has kept it. */
const keptKeys = (page: Page) => expect.poll(() => page.evaluate((name) => [sessionStorage.getItem(name), localStorage.getItem(name)], STORED));

test('the AI key, remembered, is in sessionStorage and localStorage, and in no IndexedDB database', async ({ page, browserName }) => {
  await setKeyAndAsk(page, browserName, true);
  await keptKeys(page).toEqual([KEY, KEY]);
  // The monoserver's workspace among them, so the scan reads something
  expect(await inIndexedDb(page, KEY)).toEqual({ databases: expect.arrayContaining([expect.any(String)]), holding: [] });
});

test('the AI key, not remembered, is in sessionStorage only, and in no IndexedDB database', async ({ page, browserName }) => {
  await setKeyAndAsk(page, browserName, false);
  await keptKeys(page).toEqual([KEY, null]);
  expect(await inIndexedDb(page, KEY)).toEqual({ databases: expect.arrayContaining([expect.any(String)]), holding: [] });
});

test("another provider's key, OpenAI's, saved in Settings → AI, has the assistant ask that vendor only", async ({ page, browserName }) => {
  // The assistant's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's assistant would call the real vendor");
  const openaiKey = 'sk-proj-e2e-openai-key';
  const keys: string[] = [];
  const bodies: string[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
  await page.context().route(`${OPENAI_VENDOR}/**`, async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    keys.push(request.headers()['authorization'] ?? '');
    bodies.push(request.postData() ?? '');
    await route.fulfill({
      status: 200, headers: cors, contentType: 'application/json',
      body: JSON.stringify({ id: 'chatcmpl-e2e', choices: [{ index: 0, message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }] }),
    });
  });

  await page.goto('/dagboards/_new');
  await page.locator('[data-tour="dagboard-toolbar"]').getByRole('button', { name: 'Open AI assistant' }).click();
  await page.getByRole('complementary').getByRole('button', { name: 'Set up AI', exact: true }).click();
  const part = aiSourcePart(page);
  await part.getByLabel('Provider', { exact: true }).click();
  await page.getByRole('option', { name: 'OpenAI', exact: true }).click();
  await expect(part.getByLabel('Model', { exact: true })).toHaveValue('GPT-5.5');
  await part.getByLabel('OpenAI API key').fill(openaiKey);
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part.getByRole('status')).toHaveText('Saved.');
  await page.keyboard.press('Escape');

  const question = page.getByRole('textbox', { name: 'Ask the assistant' });
  await question.fill('Say hello');
  await question.press('Enter');
  await expect(page.getByTestId('assistant-answer').getByText(ANSWER)).toBeVisible();
  expect(keys).toEqual([`Bearer ${openaiKey}`]);
  expect(JSON.parse(bodies[0]!)).toMatchObject({ model: 'gpt-5.5' });
  expect(bodies[0]).toContain('Say hello');
});

test("a new brick's Suggest Code, with no AI set up, shows Set up AI in place of its prompt, which shows once the key is saved", async ({ page }) => {
  await fakeVendor(page);
  await page.goto('/bricks/_new');
  const suggest = page.getByRole('button', { name: 'Set up AI to suggest code' });
  await expect(suggest).toBeEnabled();
  await suggest.click();
  const main = page.getByRole('main');
  const prompt = page.locator('[data-tour="function-ai-code-prompt"]');
  const setUp = main.getByRole('button', { name: 'Set up AI', exact: true });
  await expect(setUp).toBeVisible();
  await expect(prompt).toHaveCount(0);

  // Its card opens Settings → AI, whose Save keeps the key, and the panel takes a prompt
  await setUp.click();
  const part = aiSourcePart(page);
  await part.locator('input[type="password"]').fill(KEY);
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part.getByRole('status')).toHaveText('Saved.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(prompt).toBeVisible();
  await expect(setUp).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Suggest Code', exact: true })).toBeVisible();
});

test("the home's prompt, with no AI set up, opens the draft with its question waiting, then Set up AI over it, whose Start building has the assistant ask the vendor", async ({ page, browserName }) => {
  // The assistant's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's assistant would call the real vendor");
  const { keys, bodies } = await fakeVendor(page);
  const wanted = 'Show the daily prices of a stock\nwith their 20-day moving average';
  await page.goto('/~');
  const prompt = page.getByRole('textbox', { name: 'What do you want to dagboard?' });
  await prompt.fill('Show the daily prices of a stock');
  // A new line, which Go doesn't take
  await prompt.press('Shift+Enter');
  await prompt.pressSequentially('with their 20-day moving average');
  await expect(prompt).toHaveValue(wanted);
  await prompt.press('Enter');

  // The draft first, with the layout the screen gets and the question waiting in the assistant's
  // panel, and, as no AI is set up yet, Set up AI over it
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel).toContainText(wanted);
  await expect(panel).toContainText('Ready to build this. Link an AI first, and I’ll start.');
  const dialog = page.getByRole('dialog', { name: 'Set up AI to start building' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await dialog.locator('[data-way="dagboard-to-ai"]').click();
  await dialog.locator('input[type="password"]').fill(KEY);
  await dialog.getByRole('button', { name: 'Start building' }).click();

  await expect(page.getByTestId('assistant-answer').getByText(ANSWER)).toBeVisible();
  // The assistant's first request, with the key, ends with the prompt's text
  expect(keys).toEqual([KEY]);
  const { messages } = JSON.parse(bodies[0]!) as { messages: { role: string; content: Block[] }[] };
  expect(messages.at(-1)).toEqual({ role: 'user', content: expect.arrayContaining([{ type: 'text', text: wanted }]) });
  await expect(page.getByRole('textbox', { name: 'Ask the assistant' })).toBeFocused();
});

test("the welcome's suggestion, from Use this, goes in the prompt, whose Go opens the draft with it waiting in the assistant's panel", async ({ page }) => {
  await page.goto('/~');
  const prompt = page.getByRole('textbox', { name: 'What do you want to dagboard?' });
  // The typed text starts where the prompt's own text does, so taking it doesn't move it
  const padding = (element: Element) => {
    const style = getComputedStyle(element);
    return [style.paddingTop, style.paddingLeft, style.fontSize, style.lineHeight];
  };
  expect(await page.getByTestId('prompt-suggestion').evaluate(padding)).toEqual(await prompt.evaluate(padding));
  // ↵ is over the text area once it has faded in, so a click reaches it, rather than the text area
  // under it, which took the clicks while the suggestion held and left ↵ only its fade
  const use = page.getByRole('button', { name: /^Use the suggestion: / });
  await expect(use).toHaveCSS('opacity', '1');
  expect(await use.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  await use.click();
  // The suggestion shown, which is the prompt's placeholder, as its text, with the focus
  await expect(prompt).toBeFocused();
  const suggestion = await prompt.getAttribute('placeholder');
  expect(suggestion).toBeTruthy();
  await expect(prompt).toHaveValue(suggestion!);
  await expect(page.getByTestId('prompt-suggestion')).toHaveCount(0);
  await prompt.press('Enter');

  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel).toContainText(suggestion!);
  await expect(panel).toContainText('Ready to build this. Link an AI first, and I’ll start.');
  await expect(page.getByRole('dialog', { name: 'Set up AI to start building' })).toBeVisible();
});
