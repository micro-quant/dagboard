// The assistant as the right sidebar, in a browser, where jsdom has no layout. At 1440 px it
// docks beside a dagboard and a brick, whose content ends at its edge, and stays away from the
// home, which has no robot to open it; its handle resizes it from 320 px to half the window; a
// reload keeps its width and whether it's open; Ctrl/⌘+I and the top bar's robot toggle it; and
// the dagboard's full view hides it. At 390 px it's a full-height sheet over the page, as the
// menu's is, which the top bar opens and its × closes. Each page's look is attached to the test.
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const BRICK = '/microquant/brickutils/bricks/txt.uppercase';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
// A sheet's width on a phone: the screen's but a strip of the scrim, at most 400 px
const SHEET = Math.min(PHONE.width - 48, 400);

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

const aside = (page: Page) => page.getByTestId('main-aside');

const toPixels = (box: { x: number; y: number; width: number; height: number }) => ({
  x: Math.round(box.x),
  y: Math.round(box.y),
  width: Math.round(box.width),
  height: Math.round(box.height),
});
const resizer = (page: Page) => aside(page).getByTestId('drawer-resizer');

/** The sidebar's box, once it has slid in and stopped, to the pixel, as WebKit lays out in 64ths. */
async function asideBox(page: Page) {
  await expect(aside(page)).toBeInViewport({ ratio: 1 });
  await expect(async () => {
    const [a, b] = [await aside(page).boundingBox(), await aside(page).boundingBox()];
    expect(a).toEqual(b);
  }).toPass();
  return toPixels((await aside(page).boundingBox())!);
}

/** Waits for the sidebar to slide out. */
async function asideClosed(page: Page): Promise<void> {
  await expect(aside(page)).not.toBeInViewport();
}

/** Checks the page beside the sidebar ends at its edge: `main`'s content and `beside`, if given. */
async function docked(page: Page, beside?: Locator): Promise<void> {
  const edge = (await asideBox(page)).x;
  const main = page.locator('main');
  const box = (await main.boundingBox())!;
  const padding = await main.evaluate((element) => parseFloat(getComputedStyle(element).paddingRight));
  expect(Math.abs(box.x + box.width - padding - edge)).toBeLessThan(1.5);
  if (beside) {
    const its = (await beside.boundingBox())!;
    expect(its.x + its.width).toBeLessThanOrEqual(edge + 1);
  }
}

/** Drags the sidebar's handle `by` pixels to the left. */
async function drag(page: Page, by: number): Promise<void> {
  const handle = (await resizer(page).boundingBox())!;
  const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - by / 2, y, { steps: 4 });
  await page.mouse.move(x - by, y, { steps: 4 });
  await page.mouse.up();
}

const stored = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key);

test("at 1440 px the assistant docks beside a brick and a dagboard, resizes, is remembered, and stays away from the home", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await page.goto(BRICK);
  const bar = page.getByTestId('brick-bar');
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  await expect(aside(page)).not.toBeInViewport();

  // Ctrl/⌘+I opens it, at 360 px, beside the brick, whose top bar ends at its edge
  await page.keyboard.press('ControlOrMeta+i');
  expect((await asideBox(page)).width).toBe(360);
  await expect(aside(page)).toContainText('Assistant');
  await docked(page, bar);
  await attach(page, testInfo, 'brick-1440');

  // Its handle: a drag widens it, half the window is its widest, and Home its narrowest
  await drag(page, 200);
  expect((await asideBox(page)).width).toBe(560);
  await docked(page);
  expect(await stored(page, 'drawer-right-width')).toBe('560');
  await drag(page, 400);
  expect((await asideBox(page)).width).toBe(WIDE.width / 2);
  const handle = resizer(page);
  await handle.focus();
  await page.keyboard.press('Home');
  expect((await asideBox(page)).width).toBe(320);
  await page.keyboard.press('ArrowLeft');
  expect((await asideBox(page)).width).toBe(336);
  await handle.dblclick();
  expect((await asideBox(page)).width).toBe(360);
  await drag(page, 120);
  expect((await asideBox(page)).width).toBe(480);

  // A dagboard: open as the device left it, as wide, and the toolbar ends at its edge
  await openSample(page, PRICES);
  expect((await asideBox(page)).width).toBe(480);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await docked(page, toolbar);
  await expect(toolbar.getByRole('button', { name: 'Open AI assistant' })).toHaveAttribute('aria-pressed', 'true');
  await attach(page, testInfo, 'dagboard-1440');

  // The full view hides it, and it's back after
  await page.locator('[data-tour="dagboard-toolbar-full-screen"]').click();
  await asideClosed(page);
  await attach(page, testInfo, 'dagboard-1440-full-view');
  await page.locator('[data-tour="dagboard-toolbar-full-screen"]').click();
  expect((await asideBox(page)).width).toBe(480);

  // The home has no robot, so the assistant stays away there, and Ctrl/⌘+I doesn't bring it, while
  // the device keeps it open for the next brick or dagboard
  await page.goto('/~');
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await asideClosed(page);
  await page.keyboard.press('ControlOrMeta+i');
  await asideClosed(page);
  expect(await stored(page, 'drawer-right-state')).not.toBe('closed');
  await attach(page, testInfo, 'home-1440');

  // Back on the brick, it's open, and the robot at its top bar's end closes it, which a reload keeps
  await page.goto(BRICK);
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  expect((await asideBox(page)).width).toBe(480);
  await docked(page, bar);
  await bar.getByRole('button', { name: 'Open AI assistant' }).click();
  await asideClosed(page);
  expect(await stored(page, 'drawer-right-state')).toBe('closed');
  await page.reload();
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  await asideClosed(page);

  // Ctrl/⌘+I again, but not while typing in a field
  await page.keyboard.press('ControlOrMeta+i');
  expect((await asideBox(page)).width).toBe(480);
  const field = page.locator('main').getByRole('textbox', { name: /^txt:/ });
  await field.focus();
  await page.keyboard.press('ControlOrMeta+i');
  expect((await asideBox(page)).width).toBe(480);
  await field.blur();
  await page.keyboard.press('ControlOrMeta+i');
  await asideClosed(page);
});

test('at 390 px the assistant is a full-height sheet over the page, from the top bar', async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await openSample(page, PRICES);
  const header = page.locator('header');
  await header.getByRole('button', { name: 'Open AI assistant' }).click();
  const box = await asideBox(page);
  expect(box).toEqual({ x: PHONE.width - SHEET, y: 0, width: SHEET, height: PHONE.height });
  await expect(resizer(page)).toHaveCount(0);
  await expect(aside(page)).toContainText('Assistant');
  await attach(page, testInfo, 'dagboard-390');

  // Its × closes it, and a reload on a phone doesn't open it over the page
  await aside(page).getByRole('button', { name: 'Close the assistant' }).click();
  await asideClosed(page);
  await header.getByRole('button', { name: 'Open AI assistant' }).click();
  await asideBox(page);
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await asideClosed(page);
  await attach(page, testInfo, 'dagboard-390-reloaded');
});
