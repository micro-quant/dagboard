// The first welcome's offer of the browser's language, each in a new context: a browser
// that prefers Italian sees one line under the headline, in Italian, which doesn't move the
// prompt; its "Usa Italiano" switches the app, after which index.html drops its English copy of the
// home, and Settings → Language switches back; its × keeps English; and an English browser sees
// none.
import type { BrowserContext, Page } from '@playwright/test';
import { PRERENDERED_HOME_ID } from '../src/prerendered-home.ts';
import { expect, test } from './fixtures.ts';

/** How long the app's scripts are held back, so a copy of the home would show alone for a while. */
const SCRIPTS_HELD_MS = 3_000;

/** A page in a new context whose browser prefers `locale`, at the welcome. */
async function welcome(newContext: (options: { locale: string }) => Promise<BrowserContext>, locale: string): Promise<Page> {
  const page = await (await newContext({ locale })).newPage();
  await page.goto('/~');
  await expect(page.getByTestId('sample-tile').first()).toBeVisible();
  return page;
}

/** The welcome's prompt's top, in px. */
async function promptTop(page: Page): Promise<number> {
  return (await page.getByRole('main').locator('[data-prompt] textarea').first().boundingBox())!.y;
}

test("a browser that prefers Italian is offered Italian once, on the welcome, which Use switches to and Settings → Language back", async ({ newContext }) => {
  const page = await welcome(newContext, 'it-IT');
  const main = page.getByRole('main');
  const offer = main.getByTestId('language-offer');
  await expect(offer).toHaveText(/^dagboard\.ai è disponibile anche in Italiano\.Usa Italiano/);
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Build intelligible apps by assembling code bricks.');

  await offer.getByRole('button', { name: 'Usa Italiano' }).click();
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Costruisci app comprensibili assemblando brick di codice.');
  await expect(offer).toHaveCount(0);

  // Once Italian is chosen, the next page keeps no English copy of the home, even while the app's
  // scripts are held back
  await page.context().route(/\/assets\/[^/]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SCRIPTS_HELD_MS));
    await route.fallback();
  });
  await page.goto('/~', { waitUntil: 'commit' });
  await expect(page.locator('#root')).toBeAttached();
  await expect(page.locator(`#${PRERENDERED_HOME_ID}`)).toHaveCount(0);
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Costruisci app comprensibili assemblando brick di codice.');
  await expect(main.getByTestId('language-offer')).toHaveCount(0);
  await page.context().unrouteAll();

  // Settings → Language switches back, and the offer doesn't show again
  await page.getByTestId('sidebar').getByRole('button', { name: 'Impostazioni', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sezioni delle impostazioni' }).getByRole('button', { name: /^Lingua/ }).click();
  await page.getByTestId('language').click();
  await page.getByRole('option', { name: 'English', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Build intelligible apps by assembling code bricks.');
  await page.reload();
  await expect(page.getByTestId('sample-tile').first()).toBeVisible();
  await expect(main.getByTestId('language-offer')).toHaveCount(0);
});

test("the offer's × keeps English, without moving the prompt, and the offer doesn't show again", async ({ newContext }) => {
  const page = await welcome(newContext, 'it-IT');
  const offer = page.getByRole('main').getByTestId('language-offer');
  await expect(offer).toBeVisible();
  const top = await promptTop(page);

  await offer.getByRole('button', { name: 'Mantieni l’inglese' }).click();
  await expect(offer).toHaveCount(0);
  expect(await promptTop(page)).toBe(top);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Build intelligible apps by assembling code bricks.');

  await page.reload();
  await expect(page.getByTestId('sample-tile').first()).toBeVisible();
  await expect(page.getByRole('main').getByTestId('language-offer')).toHaveCount(0);
});

test('an English browser is offered no language', async ({ newContext }) => {
  const page = await welcome(newContext, 'en-GB');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Build intelligible apps by assembling code bricks.');
  await expect(page.getByRole('main').getByTestId('language-offer')).toHaveCount(0);
});
