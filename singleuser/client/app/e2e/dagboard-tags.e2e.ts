// The Dagboards page's tags, in a browser, with two samples whose tags overlap: as chips by
// default, under each card's title and on a bar above the list with how many dagboards have each.
// A chip toggles its tag in the filter, from a card without opening it, or from the bar, which
// clears it, and matches any of the tags picked or all of them; a chip takes the focus and toggles
// with Space and Enter, which the page's typing into the search leaves alone. The toggle next to
// Group by shows a section for each tag instead, with a dagboard under each of its tags. At 390 px
// the bar wraps, with no sideways scroll. Each look is attached to the test.
import type { Page, TestInfo } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';

const PRICES = 'Prices and indicators';
const PORTFOLIO = 'Portfolio and PnL';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** The Dagboards page, with the two samples: Prices's tags are sample, technical analysis and synthetic data, Portfolio's sample, portfolio and synthetic data. */
async function dagboards(page: Page): Promise<void> {
  await openSample(page, 'prices-and-indicators');
  await openSample(page, 'portfolio-and-pnl');
  await page.goto('/dagboards');
}

/** Each dagboard's link, which is its card's title, in the list's order. */
const cards = (page: Page) => page.getByRole('main').locator('.dashboard-card');
/** The card whose link is titled `title`: its tags are buttons beside the link, not inside it. */
const card = (page: Page, title: string) =>
  page.getByRole('main').locator('.mantine-Card-root').filter({ has: page.locator('.dashboard-card', { hasText: title }) });
const bar = (page: Page) => page.getByTestId('tag-chip-bar');

test("each dagboard's tags are chips that filter the list, from its card or the bar, which counts them, clears them and matches any or all of them", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await dagboards(page);
  await expect(cards(page)).toHaveCount(2);
  await expect(bar(page).locator('[data-tag]')).toHaveText(['portfolio1', 'sample2', 'synthetic data2', 'technical analysis1']);
  const prices = card(page, PRICES);
  await expect(prices.locator('[data-tag]')).toHaveText(['sample', 'technical analysis', 'synthetic data']);
  await attach(page, testInfo, 'chips-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await attach(page, testInfo, 'chips-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // A card's chip filters to its tag, and stays on the page, and again clears it
  const analysis = prices.locator('[data-tag="technical analysis"]');
  await analysis.click();
  await expect(page).toHaveURL(/\/dagboards$/);
  await expect(cards(page)).toHaveText([new RegExp(`^${PRICES}`)]);
  await expect(analysis).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page).locator('[data-tag="technical analysis"]')).toHaveAttribute('aria-pressed', 'true');
  await analysis.click();
  await expect(cards(page)).toHaveCount(2);
  await expect(bar(page).getByRole('button', { name: 'Clear' })).toHaveCount(0);

  // Two tags picked on the bar match the dagboards with any of them, or with All, both
  await bar(page).locator('[data-tag="sample"]').click();
  await bar(page).locator('[data-tag="portfolio"]').click();
  await expect(cards(page)).toHaveCount(2);
  await bar(page).getByLabel('Match', { exact: true }).getByText('All', { exact: true }).click();
  await expect(cards(page)).toHaveText([new RegExp(`^${PORTFOLIO}`)]);
  await attach(page, testInfo, 'chips-all');
  await bar(page).getByRole('button', { name: 'Clear' }).click();
  await expect(cards(page)).toHaveCount(2);
  await expect(bar(page).locator('[aria-pressed="true"]')).toHaveCount(0);
});

test("a tag's chip takes the focus and toggles with Space and Enter, and typing on the page still searches", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await dagboards(page);
  const search = page.getByPlaceholder('Search dagboards...');
  const sample = bar(page).locator('[data-tag="sample"]');
  const portfolio = bar(page).locator('[data-tag="portfolio"]');

  await portfolio.focus();
  await page.keyboard.press('Tab');
  await expect(sample).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(portfolio).toBeFocused();
  await page.keyboard.press('Space');
  await expect(portfolio).toHaveAttribute('aria-pressed', 'true');
  await expect(cards(page)).toHaveText([new RegExp(`^${PORTFOLIO}`)]);
  // Space didn't go into the search, whose box shows while it has something
  await expect(search).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(portfolio).toHaveAttribute('aria-pressed', 'false');
  await expect(cards(page)).toHaveCount(2);

  // Letters still search the list, and Escape clears it
  await page.keyboard.type('pric');
  await expect(search).toHaveValue('pric');
  await expect(cards(page)).toHaveText([new RegExp(`^${PRICES}`)]);
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(2);
});

test('the toggle next to Group by shows a section for each tag, with a dagboard under each of its own, and no chips', async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await dagboards(page);
  await page.getByRole('button', { name: 'Open data processing controls' }).click();
  await page.getByLabel('Tags', { exact: true }).getByText('By tag', { exact: true }).click();
  await page.keyboard.press('Escape');

  const main = page.getByRole('main');
  await expect(main.locator('.mantine-Accordion-control')).toHaveText(['portfolio1', 'sample2', 'synthetic data2', 'technical analysis1']);
  await expect(cards(page).filter({ hasText: PRICES })).toHaveCount(3);
  await expect(cards(page).filter({ hasText: PORTFOLIO })).toHaveCount(3);
  await expect(main.locator('[data-tag]')).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await attach(page, testInfo, 'grouped-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await attach(page, testInfo, 'grouped-dark');

  // And back to the chips
  await page.getByRole('button', { name: 'Open data processing controls' }).click();
  await page.getByLabel('Tags', { exact: true }).getByText('Tag chips', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(bar(page).locator('[data-tag]')).toHaveCount(4);
  await expect(cards(page)).toHaveCount(2);
});

test('at 390 px the chip bar wraps inside the page, with no sideways scroll', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await dagboards(page);
  const chips = bar(page).locator('[data-tag]');
  await expect(chips).toHaveCount(4);
  const boxes = await chips.evaluateAll((shown) => shown.map((chip) => chip.getBoundingClientRect()).map(({ top, right }) => ({ top, right })));
  expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBeGreaterThan(1);
  for (const { right } of boxes) {
    expect(right).toBeLessThanOrEqual(PHONE.width);
  }
  // Nor do the cards stick out, which the list's own scroll, up and down only, would cut off
  for (const right of await cards(page).evaluateAll((shown) => shown.map((card) => card.getBoundingClientRect().right))) {
    expect(right).toBeLessThanOrEqual(PHONE.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  await attach(page, testInfo, 'chips-phone-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await attach(page, testInfo, 'chips-phone-dark');
});
