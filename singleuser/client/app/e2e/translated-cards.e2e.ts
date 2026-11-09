// The first-use tips' and the first-app tutorial's cards in German, whose labels are longer than
// English's: every button in the brick editor's tip, at a desktop's width and a phone's, and in
// step 1 of the tutorial, at a desktop's, shows its whole label, inside its card, as in English.
import type { Locator, Page } from '@playwright/test';
import { LOCALE_KEY } from '../src/locale-key.ts';
import { expect, test } from './fixtures.ts';

/** A desktop's width. */
const DESKTOP = 1440;
/** The widths the tip's card is checked at: a desktop's and a phone's. */
const WIDTHS = [DESKTOP, 390];

/** Chooses German in Settings → Language before the app's first page loads. */
async function inGerman(page: Page): Promise<void> {
  await page.context().addInitScript(
    ([key, choice]) => localStorage.getItem(key) === null && localStorage.setItem(key, choice),
    [LOCALE_KEY, JSON.stringify({ language: 'de', formats: null, timeZone: null })] as const,
  );
}

/** The labels of `card`'s buttons that are cut short or reach past the card's right edge. */
const cutOrOutside = (card: Locator) =>
  card.evaluate((element) => {
    const right = element.getBoundingClientRect().right;
    return [...element.querySelectorAll('button')]
      .filter((button) => {
        const label = document.createRange();
        label.selectNodeContents(button);
        const box = button.getBoundingClientRect();
        return label.getBoundingClientRect().width > box.width + 0.5 || box.right > right + 0.5;
      })
      .map((button) => button.textContent);
  });

for (const width of WIDTHS) {
  test(`a tip's buttons show their whole German labels, inside the card, ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await inGerman(page);
    await page.goto('/bricks/_new');
    const tip = page.locator('[data-tip-set]');
    await expect(tip.getByRole('button', { name: 'Keine Tipps mehr zeigen' })).toBeVisible();
    await expect.poll(() => cutOrOutside(tip)).toEqual([]);
  });
}

// The tutorial builds a dagboard, so a phone's screen, which has no edit mode, doesn't offer it
test(`the tutorial's step 1 shows its assistant link and buttons whole in German, inside the card, ${DESKTOP} px wide`, async ({ page }) => {
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await inGerman(page);
  await page.goto('/dagboards/_new');
  await page.locator('[data-first-app="offer"]').getByRole('button', { name: 'Starten' }).click();
  const step = page.locator('[data-first-app="step"]');
  await expect(step).toHaveAttribute('data-first-app-step', 'input');
  await expect(step.getByRole('button', { name: 'Oder beschreiben Sie Ihre App und lassen Sie den Assistenten sie bauen' })).toBeVisible();
  await expect.poll(() => cutOrOutside(step)).toEqual([]);
});
