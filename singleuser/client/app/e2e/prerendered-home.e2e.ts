// index.html's copy of the first visit's home, on the release: without JavaScript, it shows
// the welcome, with its headline, prompt and samples, and its buttons disabled; what a visitor types into it before the app
// has loaded, or while the app takes over, is all in the app's prompt, focused, so typing goes on there, and
// what they sent with Enter there is sent once the app takes over; a click whose press began on it
// before the app took over still clicks; and
// another page, a page that a Service Worker controls, and the home once it has shown dagboards
// keep no copy, even without a Service Worker.
import type { BrowserContext, Page } from '@playwright/test';
import { SAMPLES } from '@microquant/samples';
import { PRERENDERED_HOME_ID } from '../src/prerendered-home.ts';
import { expect, openSample, test } from './fixtures.ts';
import { PRICES } from './helpers.ts';

/** The prompt's label. */
const QUESTION = 'What do you want to dagboard?';
/** The welcome's headline. */
const HEADLINE = 'Build intelligible apps by assembling code bricks.';
const COPY = `#${PRERENDERED_HOME_ID}`;
/** The welcome's samples' links: the featured, by their places, then the others in the gallery's order, four at most. */
const WELCOME_LINKS = [...SAMPLES].sort((a, b) => (a.featured ?? Number.MAX_SAFE_INTEGER) - (b.featured ?? Number.MAX_SAFE_INTEGER)).slice(0, 4).map(({ file }) => `/samples/${file}`);
/** How long the app's scripts are held back, so the copy shows alone for a while. */
const SCRIPTS_HELD_MS = 3_000;

test("the first visit's home paints without JavaScript", async ({ newContext }, testInfo) => {
  const context = await newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/~');
  // In the light scheme, which the page sets without its script
  const home = page.locator(`${COPY} [data-scheme="light"]`);
  await expect(home.getByRole('heading', { level: 1 })).toHaveText(HEADLINE);
  await expect(home.getByRole('textbox')).toBeVisible();
  // Its buttons do nothing until the app takes over
  await expect(home.getByRole('button', { name: 'Upgrade a notebook' })).toBeDisabled();
  for (const link of WELCOME_LINKS) {
    // A tile, which has its sample's line as its title
    await expect(home.locator(`a[href="${link}"][title]`)).toBeVisible();
  }
  // Open a sample links the featured sample, the row's first, as a plain link too
  await expect(home.getByRole('link', { name: 'Open a sample' })).toHaveAttribute('href', WELCOME_LINKS[0]!);
  await expect(page.locator(`${COPY} [data-scheme="dark"]`)).toBeHidden();
  await expect(page.locator('#root')).toBeEmpty();
  await testInfo.attach('without-javascript.png', { body: await page.screenshot(), contentType: 'image/png' });
});

test("what's typed into the first visit's home before the app has loaded is in the app's prompt", async ({ newContext }) => {
  const page = await heldBack(newContext);
  const copied = page.locator(`${COPY} textarea`);
  await copied.click();
  await page.keyboard.type('Prices of my portfolio');
  // Still the copy's
  await expect(page.locator(COPY)).toHaveCount(1);

  await expect(page.locator(COPY)).toHaveCount(0, { timeout: 30_000 });
  const prompt = page.getByRole('main').getByRole('textbox', { name: QUESTION });
  await expect(prompt).toHaveValue('Prices of my portfolio');
  await expect(prompt).toBeFocused();
  await page.keyboard.type(', weekly');
  await expect(prompt).toHaveValue('Prices of my portfolio, weekly');
});

/** A page whose app's scripts are held back while the visitor types into the copy. */
async function heldBack(newContext: () => Promise<BrowserContext>): Promise<Page> {
  const context = await newContext();
  await context.route(/\/assets\/[^/]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SCRIPTS_HELD_MS));
    await route.fallback();
  });
  const page = await context.newPage();
  await page.goto('/~', { waitUntil: 'commit' });
  // Once the page's script has run, which leaves one scheme's copy: before it, both are there.
  // The app's root follows it in the page
  await expect(page.locator('#root')).toBeAttached();
  await expect(page.locator(`${COPY} > [data-scheme]`)).toHaveCount(1);
  return page;
}

test("what's sent with Enter from the first visit's home before the app has loaded opens the draft with it, once the app takes over", async ({ newContext }) => {
  const page = await heldBack(newContext);
  const copied = page.locator(`${COPY} textarea`);
  await copied.click();
  await page.keyboard.type('Prices of my portfolio');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('weekly');
  await page.keyboard.press('Enter');
  // A new line only from Shift+Enter, and still the copy's
  await expect(copied).toHaveValue('Prices of my portfolio\nweekly');
  await expect(page.locator(COPY)).toHaveCount(1);

  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/, { timeout: 30_000 });
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel).toContainText('Prices of my portfolio\nweekly');
});

test("what's typed into the first visit's home while the app takes over is all in the app's prompt", async ({ newContext }) => {
  const page = await heldBack(newContext);
  const copied = page.locator(`${COPY} textarea`);
  await copied.click();
  // Typed in bursts, as fast as the keyboard sends them, until the app has taken over, and one more
  let typed = '';
  for (let copied = true; copied; ) {
    copied = (await page.locator(COPY).count()) > 0;
    const burst = 'the prices of my portfolio, weekly, '.repeat(2);
    await page.keyboard.type(burst);
    typed += burst;
  }
  await expect(page.locator(COPY)).toHaveCount(0);
  const prompt = page.getByRole('main').getByRole('textbox', { name: QUESTION });
  await expect(prompt).toHaveValue(typed);
  await expect(prompt).toBeFocused();
});

test("a click that begins on the first visit's home before the app takes over clicks there once released", async ({ newContext }) => {
  const page = await heldBack(newContext);
  const link = page.locator(COPY).getByRole('link', { name: 'DIY from scratch' });
  const { x, y, width, height } = (await link.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  // The app's home has loaded behind the copy, which stays while the press does
  await expect(page.locator(`${COPY}[data-taking-over]`)).toHaveCount(1, { timeout: 30_000 });
  await page.mouse.up();
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
});

test("another page, a returning visitor and the home with dagboards keep no copy of the first visit's home", async ({ newContext }) => {
  // Another page
  const elsewhere = await (await newContext()).newPage();
  await elsewhere.goto('/about');
  await expect(elsewhere.locator(COPY)).toHaveCount(0);

  // A returning visitor, whose page the Service Worker controls
  const returning = await (await newContext()).newPage();
  await returning.goto('/~');
  await expect(returning.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(HEADLINE);
  // Once the release is ready: until then, it leaves the navigations to the network, whose pages
  // Firefox shows as not controlled, and the release's release.json in its cache comes before the
  // worker serves it. So the visitor returns until a visit is the worker's.
  await expect
    .poll(
      async () => {
        await returning.goto('/~');
        return returning.evaluate(() => navigator.serviceWorker.controller !== null);
      },
      { message: 'a return to / that the Service Worker controls', timeout: 120_000, intervals: [1_000] },
    )
    .toBe(true);
  await expect(returning.locator(COPY)).toHaveCount(0);

  // The home once it has shown dagboards, without a Service Worker
  const page = await (await newContext({ serviceWorkers: 'block' })).newPage();
  await page.goto('/~');
  await expect(page.locator(COPY)).toHaveCount(1);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(HEADLINE);
  await openSample(page, PRICES);
  await page.goto('/~');
  await expect(page.getByRole('main').locator('[data-prompt="line"]')).toBeVisible();
  await page.goto('/~');
  await expect(page.locator(COPY)).toHaveCount(0);
});
