// The first-app tutorial on the release: on a new visitor's first new, empty dagboard, its
// offer beside the +, while the first-use tips and the first brick's callout wait, then its seven
// steps, each moving on once it's done and counting its parts as they're done, with Fill in for the
// exact names, to an app whose chart shows the prices' moving average, computed again for another
// ticker and saved, and its end, which a live region says and Escape closes; it isn't offered
// again, and the next new dagboard has the tips that waited for it, then the callout. The offer,
// which a live region says and Tab from the + reaches, and its Not now, from the keyboard, after
// which the tips and the callout come back, and Learn more's "Tutorial: build your first app",
// which starts it on a new dagboard, with Skip step, Back, Next and End tutorial from the keyboard. The fixtures check that no request leaves the origin.
import type { Page } from '@playwright/test';
import { AVERAGE_BRICK, PRICES_BRICK, REAL_PRICES_BRICK } from '@microquant/ui-core/core/tips/first-app.ts';
import { expect, test } from './fixtures.ts';

const offerOf = (page: Page) => page.locator('[data-first-app="offer"]');
const tooltipOf = (page: Page) => page.locator('[data-first-app="step"]');
const calloutOf = (page: Page) => page.locator('[data-tour="dagboard-first-brick"]');

/**
 * Waits for the tutorial's step `n`, `id`, in its tooltip and its live region, with each of its
 * buttons' whole label shown, as beside the brick editor, where the tooltip is narrow.
 */
async function atStep(page: Page, n: number, id: string): Promise<void> {
  const tooltip = tooltipOf(page);
  await expect(tooltip).toHaveAttribute('data-first-app-step', id);
  await expect(tooltip).toContainText(`Step ${n} of 7`);
  await expect(page.getByRole('status').filter({ hasText: /^Step \d of 7/ })).toContainText(`Step ${n} of 7`);
  const cut = () =>
    tooltip.getByRole('button').evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          const label = document.createRange();
          label.selectNodeContents(button);
          return label.getBoundingClientRect().width > button.getBoundingClientRect().width;
        })
        .map((button) => button.textContent),
    );
  await expect.poll(cut).toEqual([]);
}

test("a new visitor builds a first app with the tutorial on their first new dagboard, in seven steps that each move on once done, to a chart with data, and it isn't offered again", async ({ page }) => {
  await page.goto('/~');
  await page.getByRole('link', { name: 'DIY from scratch' }).click();
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  const offer = offerOf(page);
  await expect(offer).toContainText('Build your first app in 2 minutes?');
  // Said once, as it shows unasked and leaves the focus where it was
  await expect(page.getByRole('status').filter({ hasText: 'Build your first app in 2 minutes?' })).toContainText('Press Tab from the add button');
  await expect(offer.locator(':focus')).toHaveCount(0);
  await expect(page.locator('[data-tip-set]')).toHaveCount(0);
  await expect(calloutOf(page)).toHaveCount(0);
  await offer.getByRole('button', { name: 'Start' }).click();

  const tooltip = tooltipOf(page);
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  const picker = page.getByRole('dialog', { name: 'Select Logic Brick' });
  const link = async (slot: string, source: string | RegExp) => {
    await editor.locator(`[data-tour="input-slot-connector-${slot}"]`).click();
    await page.getByRole('option', { name: source }).click();
  };
  const save = async () => {
    await editor.locator('[data-tour="node-editor-save-button"]').click();
    await expect(editor).toHaveCount(0);
  };
  const pick = async (search: string, brick: string) => {
    await picker.getByPlaceholder('Logic Brick ID').fill(search);
    await page.getByRole('option', { name: new RegExp(brick.replaceAll('.', '\\.')) }).click();
  };

  // 1. An input, Ticker: the tooltip follows each control to use, and the keyboard reaches it
  await atStep(page, 1, 'input');
  await expect(tooltip).toContainText('Click the + to add an input for the ticker');
  await expect(tooltip).toContainText('Step 1 of 7 · part 1 of 4');
  await expect(tooltip.getByRole('button', { name: 'Or describe your app and let the assistant build it' })).toBeVisible();
  await tooltip.focus();
  await expect(tooltip).toBeFocused();
  await plus.click();
  await expect(tooltip).toContainText('Pick Input Brick');
  // Each part moves the count on, in the tooltip and the live region
  await expect(tooltip).toContainText('part 2 of 4');
  await expect(page.getByRole('status').filter({ hasText: /^Step \d of 7/ })).toContainText('Step 1 of 7 · part 2 of 4');
  await page.locator('[data-tour="dagboard-add-input"]').click();
  await expect(tooltip).toContainText('Pick Text Input');
  await page.locator('[data-tour="input-widget-card-text-input"]').click();
  await expect(tooltip).toContainText('Name it Ticker');
  await expect(tooltip).toContainText('part 4 of 4');
  // Fill in puts the exact name in the field, without saving
  await tooltip.getByRole('button', { name: 'Fill in Ticker' }).click();
  await expect(editor.getByPlaceholder('Label')).toHaveValue('Ticker');
  await expect(editor).toBeVisible();
  await save();

  // 2. The library's prices brick, done once it's picked, in its editor
  await atStep(page, 2, 'brick');
  await plus.click();
  await page.locator('[data-tour="dagboard-add-logic"]').click();
  await expect(tooltip).toContainText(`pick ${PRICES_BRICK}`);
  // and in the brick picker's search, without picking. Once the picker has given its search the
  // focus, as it does on a timer as it opens: the search puts back what's picked, nothing, as it
  // loses the focus, so a focus that came to it after Fill in, and went on, would empty it
  const searchField = picker.getByPlaceholder('Logic Brick ID');
  await expect(searchField).toBeFocused();
  await tooltip.getByRole('button', { name: 'Fill in pseudorandom_hloc' }).click();
  await expect(searchField).toHaveValue('pseudorandom_hloc');
  await page.getByRole('option', { name: new RegExp(PRICES_BRICK.replaceAll('.', '\\.')) }).click();

  // 3. Wired to the input there, with its dates
  await atStep(page, 3, 'wire');
  await expect(tooltip).toContainText('Pick Ticker for id');
  await link('id', 'Ticker');
  const description = editor.getByText('Returns a timeseries');
  await editor.getByPlaceholder('Date').first().click();
  await page.getByRole('button', { name: 'T-1Y' }).click();
  await description.click();
  await editor.getByPlaceholder('Date').nth(1).click();
  await page.getByRole('button', { name: 'Today' }).last().click();
  await description.click();
  await save();

  // 4. The prices' moving average
  await atStep(page, 4, 'compute');
  await plus.click();
  await page.locator('[data-tour="dagboard-add-logic"]').click();
  await expect(tooltip).toContainText(`pick ${AVERAGE_BRICK}`);
  await pick('simple_moving_avg', AVERAGE_BRICK);
  await expect(tooltip).toContainText(`Pick ${PRICES_BRICK} for ts`);
  // The list's option to pick is marked
  await editor.locator('[data-tour="input-slot-connector-ts"]').click();
  await expect(page.locator('[data-first-app-ring="option"]')).toBeVisible();
  await page.getByRole('option', { name: /pseudorandom_hloc/ }).click();
  await expect(page.locator('[data-first-app-ring="option"]')).toHaveCount(0);
  await save();

  // 5. A line chart of it, which computes once Edit is off, for the prices brick's own ticker
  await atStep(page, 5, 'chart');
  await plus.click();
  await page.locator('[data-tour="dagboard-add-viz"]').click();
  await page.locator('[data-tour="input-widget-card-line-chart"]').click();
  await expect(tooltip).toContainText(`Pick ${AVERAGE_BRICK}, the average brick’s output`);
  await editor.locator('[data-tour^="input-slot-connector-"]').first().click();
  await page.getByRole('option', { name: /simple_moving_avg/ }).click();
  await save();
  await expect(tooltip).toContainText('Turn Edit off to use your app');
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();

  // 6. The chart has data, and a ticker computes it again
  await atStep(page, 6, 'try');
  await expect(page.locator('[data-tour^="viz-widget-"] canvas').first()).toBeVisible();
  // The prices are made up, for no ticker until one's typed
  await expect(tooltip).toContainText('The chart shows made-up prices and their average, for no ticker until you type one');
  await expect(tooltip).toContainText('Type a ticker in Ticker');
  const ticker = page.getByRole('textbox', { name: 'Ticker' });
  await ticker.fill('AAPL');
  await ticker.press('Enter');

  // 7. Saved, with a name, which ends it on the saved dagboard
  await atStep(page, 7, 'save');
  await page.getByRole('group', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await expect(tooltip).toContainText('Name your app');
  await page.locator('input[data-tour="save-dashboard-name-input"]').fill('Prices');
  await page.locator('[data-tour="save-dashboard-form-save-button"]').click();
  await expect(page).toHaveURL(/\/dagboards\/Prices/);
  const end = page.locator('[data-first-app="end"]');
  await expect(end).toContainText('Done: that’s a dagboard');
  await expect(end.getByRole('button', { name: 'Make' })).toBeVisible();
  await expect(end).toContainText(`Its prices are made up by ${PRICES_BRICK}, a mock feed. For real ones, swap in ${REAL_PRICES_BRICK} later`);
  await expect(tooltip).toHaveCount(0);
  // Said once it shows, as it takes no focus from the Save dialog
  await expect(page.getByRole('status').filter({ hasText: 'Done: that’s a dagboard' })).toContainText('Next, make bricks of your own with Make');
  // Escape closes it, as Close does, and the focus goes back to the toolbar it came from. The first
  // save's toast, which Escape closes first, may take an Escape before it
  await page.locator('[data-tour="dagboard-toolbar-edit"]').focus();
  await end.getByRole('button', { name: 'Make' }).focus();
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(end).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toBeFocused();

  // Not offered again: a new dagboard has the edit mode's tips, which waited while it showed, then
  // the callout, which waits while they show
  await page.goto('/dagboards/_new');
  const tips = page.locator('[data-tip-set="dagboard-edit"]');
  await expect(tips).toBeVisible();
  await expect(offer).toHaveCount(0);
  await tips.getByRole('button', { name: 'Got it' }).click();
  await expect(calloutOf(page)).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test("the tutorial's Not now, after which the tips and the callout come back, and Learn more's Tutorial: build your first app, which starts it on a new dagboard, with Skip step, Back, Next and End tutorial from the keyboard", async ({ page, browserName }) => {
  await page.goto('/dagboards/_new');
  const offer = offerOf(page);
  // Next after the + in the Tab order: in from the +, and back with Shift+Tab
  const plus = page.locator('[data-tour="dagboard-add-floating"]');
  await expect(offer).toBeVisible();
  await plus.focus();
  await page.keyboard.press('Tab');
  await expect(offer.getByRole('button', { name: 'Not now' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(plus).toBeFocused();
  // And on from its last button to what follows the + on the page, so it can be passed by
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(offer.getByRole('button', { name: 'Start' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(offer.locator(':focus')).toHaveCount(0);
  await expect(plus).not.toBeFocused();
  // Nothing follows the + on a new dagboard, so the focus leaves the page, as Tab from the + does.
  // Firefox, with no browser window around the page to take it, leaves it on the page's body
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  if (browserName !== 'firefox') {
    await expect(page.locator('body')).not.toBeFocused();
  }
  await plus.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(offer).toHaveCount(0);
  const tips = page.locator('[data-tip-set="dagboard-edit"]');
  await expect(tips).toBeVisible();
  await tips.getByRole('button', { name: 'Got it' }).click();
  await expect(calloutOf(page)).toBeVisible();
  // Not offered again
  await page.reload();
  await expect(calloutOf(page)).toBeVisible();
  await expect(offer).toHaveCount(0);

  // Learn more's Tutorial: build your first app, on a new dagboard, at once
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Learn more' }).click();
  await page.getByRole('menuitem', { name: 'Tutorial: build your first app' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  await atStep(page, 1, 'input');
  // Asked for from the keyboard, its first card takes the focus, as Start gives it
  await expect(tooltipOf(page).getByRole('button', { name: 'Skip step' })).toBeFocused();
  await expect(offer).toHaveCount(0);
  await expect(calloutOf(page)).toHaveCount(0);

  // Tab goes through the tooltip's buttons, and on from its last, or back from its first, to the
  // + that the step points at, as Escape does; its focus stays in it as the steps change
  const tooltip = tooltipOf(page);
  const button = (name: string) => tooltip.getByRole('button', { name, exact: true });
  const add = page.locator('[data-tour="dagboard-add-floating"]');
  await tooltip.focus();
  await page.keyboard.press('Tab');
  await expect(button('Or describe your app and let the assistant build it')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('End tutorial')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('Skip step')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(add).toBeFocused();
  await button('Or describe your app and let the assistant build it').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  await button('Skip step').focus();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await atStep(page, 1, 'input');
  await button('Skip step').focus();
  await page.keyboard.press('Enter');
  await atStep(page, 2, 'brick');
  await expect(button('Skip step')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button('Back')).toBeFocused();
  await page.keyboard.press('Enter');
  // Back on a skipped step, whose Next goes on to the first step left
  await atStep(page, 1, 'input');
  await expect(button('Next')).toBeFocused();
  await page.keyboard.press('Enter');
  await atStep(page, 2, 'brick');
  await button('End tutorial').click();
  await expect(tooltip).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /^Step \d of 7/ })).toHaveCount(0);
  await expect(calloutOf(page)).toBeVisible();
});
