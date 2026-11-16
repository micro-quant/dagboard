// Pages that lay out side by side on a wide screen, at a phone's 390 px: a Logic Brick's page
// stacks its code above its inputs and outputs, each the screen's width, and the Keyboard
// shortcuts page lists its keys in each group, rather than in tables that German's longer words
// push past the screen's edge. A dagboard is only viewed there: nothing turns its edit mode on,
// and a new one opens to view too.
// Share's PDF tab shows its paper and both orientations in full.
// Settings' Theme stacks its choices where large text leaves no room for them side by side.
// A report's layout keeps its paper's width, and scrolls sideways to show all of its page.
// At 320x256, a 1280x1024 screen at 400% zoom, the menu's sheet scrolls to Settings, and its list
// of samples and dagboards keeps some height; the rail scrolls to Settings in a short window too.
// At 320 px the inputs card's fields shrink, so its Refresh and their buttons stay inside it.
// At 320 px a dialog's form wraps inside it rather than scrolling sideways.
// At 320 px the graph's legend wraps under its caption, which reads in full.
// At 320 px with the text at 200%, Settings' Sources list fits, and a line too long ends in "…".
import type { Page } from '@playwright/test';
import { LOCALE_KEY } from '../src/locale-key.ts';
import { expect, openSample, test } from './fixtures.ts';

const PHONE = { width: 390, height: 844 };
const BRICK = '/microquant/brickutils/bricks/txt.uppercase';

/** Chooses German before the app's first page loads. */
async function inGerman(page: Page): Promise<void> {
  await page.context().addInitScript(
    ([key, choice]) => localStorage.getItem(key) === null && localStorage.setItem(key, choice),
    [LOCALE_KEY, JSON.stringify({ language: 'de', formats: null, timeZone: null })] as const,
  );
}

/** Doubles the size of the page's text, as a browser's text size of 200% does. */
async function largeText(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
}

/** Whether nothing on the page sticks out past the screen's right edge, nor scrolls the page sideways. */
async function fitsTheScreen(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
}

test("at 390 px a brick's code, inputs and outputs stack, each the screen's width", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(BRICK);
  const code = page.locator('[data-panel-id="code-panel"]');
  const inputs = page.locator('[data-panel-id="inputs-panel"]');
  const outputs = page.locator('[data-panel-id="outputs-panel"]');
  // The brick is a default source's, so the page puts its panels under the read-only banner once
  // it has read the sources, and lays them out again there: measured before, a panel can be gone
  await expect(page.getByRole('alert', { name: 'brickutils is read-only' })).toBeVisible();
  await expect(page.locator('[data-tour="monaco-editor"]')).toBeVisible();
  await expect(inputs).toBeVisible();

  const [codeBox, inputsBox, outputsBox] = await Promise.all([code, inputs, outputs].map(async (panel) => (await panel.boundingBox())!));
  for (const box of [codeBox!, inputsBox!, outputsBox!]) {
    // The screen's width less the page's gutters
    expect(box.width).toBeGreaterThanOrEqual(PHONE.width - 48);
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
  }
  expect(inputsBox!.y).toBeGreaterThan(codeBox!.y + codeBox!.height - 1);
  expect(outputsBox!.y).toBeGreaterThan(inputsBox!.y + inputsBox!.height - 1);
  await fitsTheScreen(page);
});

test('at 390 px in German the Keyboard shortcuts page lists each key with its action and description, all on the screen', async ({ page }) => {
  await inGerman(page);
  await page.setViewportSize(PHONE);
  await page.goto('/shortcuts');
  const keys = page.getByRole('article').getByRole('listitem');
  await expect(keys.first()).toBeVisible();
  await expect(page.getByRole('article').getByRole('table')).toHaveCount(0);
  // Save is in two groups, the dagboards' and the brick editor's, with this computer's keys: ⌘
  // where the browser says it runs on a Mac, and Ctrl elsewhere
  await expect(keys.filter({ hasText: /(⌘|Ctrl) \+ S/ }).first()).toContainText('Speichern');

  for (const right of await keys.evaluateAll((shown) => shown.map((key) => key.getBoundingClientRect().right))) {
    expect(right).toBeLessThanOrEqual(PHONE.width);
  }
  await fitsTheScreen(page);
});

test("at 390 px Share's PDF tab shows both orientations in full, inside the dialog", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openSample(page, 'co2-at-mauna-loa');
  await page.locator('[data-tour="dagboard-toolbar-share"]').click();
  await page.locator('[data-tour="share-dialog-pdf"]').click();
  const orientation = page.locator('[data-tour="pdf-dialog-orientation"]');
  await expect(orientation).toBeVisible();
  const dialog = (await page.getByRole('dialog').boundingBox())!;
  const control = (await orientation.boundingBox())!;
  for (const label of ['Landscape', 'Portrait']) {
    const box = (await orientation.getByText(label, { exact: true }).boundingBox())!;
    expect(box.x + box.width, label).toBeLessThanOrEqual(control.x + control.width);
  }
  expect(control.x + control.width).toBeLessThanOrEqual(dialog.x + dialog.width);
  await fitsTheScreen(page);
});

test("at 320 px with the text at 200%, Settings' Theme stacks its choices, each in full, inside the section", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/?settings=appearance');
  // As a browser's text size of 200% does
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const theme = page.getByRole('radiogroup', { name: 'Theme' });
  await expect(theme).toBeVisible();
  const section = (await page.getByTestId('settings-section').boundingBox())!;
  const tops = new Set<number>();
  for (const label of ['Light', 'Dark', 'System']) {
    const box = (await theme.getByText(label, { exact: true }).boundingBox())!;
    expect(box.x + box.width, label).toBeLessThanOrEqual(section.x + section.width);
    tops.add(Math.round(box.y));
  }
  expect(tops.size).toBe(3);
});

test('at 390 px a dagboard has no way into edit mode: no Edit, none on a long-press, nor in Share', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openSample(page, 'correlation-analysis');
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await expect(toolbar.locator('[data-tour="dagboard-toolbar-graph"]')).toBeVisible();
  await expect(toolbar.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveCount(0);

  // The dagboard's own menu, as a long-press opens it, has Share… and no Edit Dashboard. At its
  // corner, off its fields: a text field's own menu is the browser's
  await page.locator('#dashboard-root').click({ button: 'right', position: { x: 2, y: 2 } });
  const share = page.getByRole('menuitem', { name: 'Share…' });
  await expect(share).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit Dashboard' })).toHaveCount(0);

  // Its Share… opens the PDF tab, which lays out the report but doesn't edit its layout
  await share.click();
  await expect(page.locator('[data-tour="pdf-dialog-report"]')).toBeVisible();
  await expect(page.locator('[data-tour="pdf-dialog-edit-report"]')).toHaveCount(0);
  await expect(page.locator('[data-tour="dagboard-add-floating"]')).toHaveCount(0);
});

test('at 390 px a new dagboard opens to view, not in edit mode: no +, no edit tips, and its card says to open it on a larger screen', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/dagboards/_new');
  const empty = page.locator('[data-tour="dagboard-empty"]');
  await expect(empty).toContainText('This dagboard is empty. Open it on a larger screen to add bricks');
  await expect(empty.locator('[data-tour="dagboard-empty-edit"]')).toHaveCount(0);
  await expect(page.locator('[data-tour="dagboard-toolbar-edit"]')).toHaveCount(0);
  await expect(page.locator('[data-tour="dagboard-add-floating"]')).toHaveCount(0);
  // The tips and the first-app tutorial wait a moment before they show
  await page.waitForTimeout(3_000);
  await expect(page.locator('[data-tip-set], [data-first-app]')).toHaveCount(0);
});

test("at 390 px a report's layout scrolls sideways to its page's right edge", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openSample(page, 'co2-at-mauna-loa');
  await page.locator('[data-tour="dagboard-toolbar-share"]').click();
  await page.locator('[data-tour="share-dialog-pdf"]').click();
  // Lays it out as the report, which then prints: the print dialog does nothing here
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute('data-printed', '');
  });
  await page.locator('[data-tour="pdf-dialog-report"]').click();
  await expect(page.locator('body[data-printed]')).toHaveCount(1);
  // The report's page keeps its paper's width, wider than the screen
  const report = page.locator('[data-tour="output-panel-0"]');
  await expect(report).toBeVisible();
  expect((await report.boundingBox())!.width).toBeGreaterThan(PHONE.width);

  // The dagboard's scroll area scrolls sideways to bring the page's right edge into view
  const viewport = page.locator('.mantine-ScrollArea-viewport:has(> div > #dashboard-root)');
  await viewport.evaluate((scroller) => scroller.scrollTo({ left: scroller.scrollWidth }));
  await expect.poll(() => viewport.evaluate((scroller) => scroller.scrollLeft)).toBeGreaterThan(0);
  const { right } = await report.evaluate((panel) => panel.getBoundingClientRect());
  expect(right).toBeLessThanOrEqual(PHONE.width);
  expect(right).toBeGreaterThan(PHONE.width / 2);
  await fitsTheScreen(page);
});

test("at 320x256, as 400% zoom, the menu's sheet scrolls to Settings, and its list keeps some height", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open the menu' }).click();
  const sidebar = page.getByTestId('sidebar');
  expect((await sidebar.locator('.mantine-ScrollArea-root').boundingBox())!.height).toBeGreaterThanOrEqual(100);
  await sidebar.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
});

test("at 320 px the inputs card keeps Refresh and a long field's clear button inside it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openSample(page, 'cluster-analysis');
  const card = page.locator('[data-tour="dagboard-inputs"]');
  const { x, width } = (await card.boundingBox())!;
  for (const button of [card.getByRole('button', { name: 'Refresh dagboard' }), card.getByRole('button', { name: 'Clear value' }).first()]) {
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(x + width);
  }
});

test("at 320 px Duplicate dagboard's form fits its dialog, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openSample(page, 'portfolio-and-pnl');
  await page.locator('[data-tour="dagboard-toolbar-more"]').click();
  await page.getByRole('menuitem', { name: 'Duplicate dagboard' }).click();
  const dialog = page.getByRole('dialog', { name: 'Duplicate dagboard' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeVisible();
  const scroller = dialog.locator('.mantine-ScrollArea-viewport').first();
  const { scrollWidth, clientWidth } = await scroller.evaluate((viewport) => ({ scrollWidth: viewport.scrollWidth, clientWidth: viewport.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test("at 320 px the graph's caption reads in full, with its legend on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openSample(page, 'prices-and-indicators');
  await page.locator('[data-tour="dagboard-toolbar-graph"]').click();
  const legend = page.locator('[data-tour="dagboard-graph-legend"]');
  await expect(legend).toBeVisible();
  const caption = legend.locator('xpath=preceding-sibling::p');
  await expect(caption).toHaveText('Graph · read-only. Turn on Edit to change it.');
  const { scrollWidth, clientWidth } = await caption.evaluate((text) => ({ scrollWidth: text.scrollWidth, clientWidth: text.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  const { x, width } = (await legend.boundingBox())!;
  expect(x + width).toBeLessThanOrEqual(320);
});

test("at 320 px with the text at 200%, Settings' Sources list fits, a line too long ending in …", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/?settings=sources');
  await largeText(page);
  const list = page.getByTestId('workspace-sources-list');
  const line = list.getByTestId('source-line').first();
  await expect(line).toBeVisible();
  // The line is cut short, in the list's width
  const text = await line.evaluate((p) => ({ scrollWidth: p.scrollWidth, clientWidth: p.clientWidth }));
  expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
  // And the list doesn't scroll sideways
  const scroller = list.locator('.mantine-ScrollArea-viewport').first();
  const { scrollWidth, clientWidth } = await scroller.evaluate((viewport) => ({ scrollWidth: viewport.scrollWidth, clientWidth: viewport.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('in a window 360 px high the rail scrolls to Settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  await openSample(page, 'co2-at-mauna-loa');
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
});
