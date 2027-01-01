// The shell's two drawers, in a browser, where jsdom has no layout: the left one, the menu,
// which is the sidebar, and the right one, the assistant's, work the same way. At 1440 px both dock,
// so the page between them ends at their edges; each handle on its inner edge resizes its drawer,
// which a reload keeps, as it keeps each one's state; the assistant's close button is at its outer
// top corner, and the sidebar has none, as it's never closed: it collapses to its rail, and the
// header stays away; and the dagboard's full view hides both, with their toggles in its
// toolbar. At 390 px each is a full-height sheet of the same width over the page, one at a time,
// over a scrim, which the scrim, Escape and a swipe towards its edge close, and the sidebar's
// collapse button too. The rail starts with the app's symbol, in the logo's ink and teal.
// Each look is attached to the test.
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const BRICK = '/microquant/brickutils/bricks/txt.uppercase';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
// A sheet's width: the screen's but a strip of the scrim, at most 400 px
const SHEET = Math.min(PHONE.width - 48, 400);

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

const drawer = (page: Page, side: 'left' | 'right') => page.locator(`[data-drawer="${side}"]`);

const toPixels = (box: { x: number; y: number; width: number; height: number }) => ({
  x: Math.round(box.x),
  y: Math.round(box.y),
  width: Math.round(box.width),
  height: Math.round(box.height),
});

/** A drawer's box, once it has slid in and stopped, to the pixel, as WebKit lays out in 64ths. */
async function boxOf(locator: Locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  await expect(async () => {
    const [a, b] = [await locator.boundingBox(), await locator.boundingBox()];
    expect(a).toEqual(b);
  }).toPass();
  return toPixels((await locator.boundingBox())!);
}

/** Drags a drawer's handle `by` pixels: to the right is positive. */
async function drag(page: Page, side: 'left' | 'right', by: number): Promise<void> {
  const handle = (await drawer(page, side).getByTestId('drawer-resizer').boundingBox())!;
  const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by / 2, y, { steps: 4 });
  await page.mouse.move(x + by, y, { steps: 4 });
  await page.mouse.up();
}

/** The labels of the buttons and links in `within` that have one, in their order. */
const labels = (within: Locator) =>
  within.locator('button[aria-label], a[aria-label]').evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')));

/** Checks the page between the drawers, inside the shell's padding for them, ends at their edges. */
async function between(page: Page, left: number, right: number): Promise<void> {
  const main = (await page.locator('main').boundingBox())!;
  const [start, end] = await page
    .locator('main')
    .evaluate((element) => [getComputedStyle(element).paddingLeft, getComputedStyle(element).paddingRight].map(parseFloat));
  expect(Math.abs(main.x + start! - left)).toBeLessThan(1.5);
  expect(Math.abs(main.x + main.width - end! - right)).toBeLessThan(1.5);
}

test('at 1440 px both drawers dock, resize, and are remembered the same way, and the assistant closes from its outer top corner, while the sidebar only collapses', async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  // A brick, beside which the assistant shows, and whose page opens with the rail, which expands
  // to the sidebar
  await page.goto(BRICK);
  const left = drawer(page, 'left');
  const right = drawer(page, 'right');
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Expand the sidebar' }).click();
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+i');

  // Both open: the sidebar at 272 px, the assistant at 360 px, and the brick between them
  let [l, r] = [await boxOf(left), await boxOf(right)];
  expect([l.x, l.width, r.width, r.x + r.width]).toEqual([0, 272, 360, WIDE.width]);
  await between(page, l.x + l.width, r.x);
  // The assistant's close button at its outer top corner, and none on the sidebar, whose collapse
  // button is at its top
  const closeR = (await right.getByRole('button', { name: 'Close the assistant' }).boundingBox())!;
  expect(r.x + r.width - (closeR.x + closeR.width)).toBeLessThan(20);
  await expect(left.getByRole('button', { name: 'Close the menu' })).toHaveCount(0);
  await expect(left.locator('.mantine-CloseButton-root')).toHaveCount(0);
  const collapse = (await page.getByTestId('sidebar').getByRole('button', { name: 'Collapse the sidebar' }).boundingBox())!;
  expect(collapse.y - l.y).toBeLessThan(20);
  await attach(page, testInfo, 'both-open-1440');

  // Each handle, on its inner edge, widens its drawer towards the page
  await drag(page, 'left', 100);
  await drag(page, 'right', -100);
  [l, r] = [await boxOf(left), await boxOf(right)];
  expect([l.width, r.width]).toEqual([372, 460]);
  await between(page, l.x + l.width, r.x);
  await attach(page, testInfo, 'both-resized-1440');

  // A reload keeps both widths, and both open
  await page.reload();
  await expect(page.getByTestId('sidebar')).toBeVisible();
  [l, r] = [await boxOf(left), await boxOf(right)];
  expect([l.width, r.width]).toEqual([372, 460]);

  // A double-click puts each back
  await left.getByTestId('drawer-resizer').dblclick();
  await right.getByTestId('drawer-resizer').dblclick();
  [l, r] = [await boxOf(left), await boxOf(right)];
  expect([l.width, r.width]).toEqual([272, 360]);

  // Closed from its corner, the assistant stays closed after a reload, and the sidebar stays, so
  // the header doesn't come back
  await right.getByRole('button', { name: 'Close the assistant' }).click();
  await expect(right).not.toBeInViewport();
  const header = page.locator('header').first();
  await expect(header).toHaveCount(0);
  await attach(page, testInfo, 'assistant-closed-1440');
  await page.reload();
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(right).not.toBeInViewport();
  await expect(header).toHaveCount(0);

  // Its shortcut opens it, with the focus in it
  await page.keyboard.press('ControlOrMeta+i');
  await boxOf(right);
  await expect(right).toBeFocused();

  // Collapsed, the sidebar is its rail, with no handle or close button, which a reload keeps, and
  // still no header
  await page.getByTestId('sidebar').getByRole('button', { name: 'Collapse the sidebar' }).click();
  await expect(page.getByTestId('sidebar-rail')).toBeVisible();
  expect((await boxOf(left)).width).toBe(68);
  await expect(left.getByTestId('drawer-resizer')).toHaveCount(0);
  await expect(left.locator('.mantine-CloseButton-root')).toHaveCount(0);
  await expect(header).toHaveCount(0);
  await attach(page, testInfo, 'rail-1440');
  await page.reload();
  expect((await boxOf(left)).width).toBe(68);
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Expand the sidebar' }).click();
  expect((await boxOf(left)).width).toBe(272);
});

test("the rail starts with the app's symbol, a link home, in the logo's ink and teal in each scheme", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await page.goto('/dagboards');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Collapse the sidebar' }).click();
  const home = page.getByTestId('sidebar-rail').getByRole('link', { name: 'Home' });
  await expect(home).toBeVisible();
  expect(await labels(page.getByTestId('sidebar-rail'))).toEqual(expect.arrayContaining(['Home', 'Expand the sidebar']));
  expect((await labels(page.getByTestId('sidebar-rail')))[0]).toBe('Home');
  const strokes = () => home.locator('path').evaluateAll((paths) => paths.map((path) => getComputedStyle(path).stroke));
  for (const [scheme, ink, teal] of [
    ['light', 'rgb(29, 43, 54)', 'rgb(47, 143, 148)'],
    ['dark', 'rgb(232, 237, 241)', 'rgb(106, 196, 201)'],
  ] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect.poll(strokes).toEqual([ink, teal]);
    const box = (await home.locator('svg').boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([28, 28]);
    await attach(page, testInfo, `rail-symbol-${scheme}`);
  }
  await home.click();
  await expect(page).toHaveURL(/\/~$/);
});

test("at 1440 px a dagboard's toolbar ends with the robot, and its full view hides both drawers and keeps their toggles", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await openSample(page, PRICES);
  const left = drawer(page, 'left');
  const right = drawer(page, 'right');
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await expect(toolbar.getByRole('button').last()).toHaveAccessibleName('Open AI assistant');
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Open AI assistant' }).click();
  await boxOf(right);
  // The rail first on a dagboard
  expect((await boxOf(left)).width).toBe(68);
  await attach(page, testInfo, 'dagboard-1440');

  // The full view: neither shows, and the toolbar starts with the menu button and ends with the robot
  await page.locator('[data-tour="dagboard-toolbar-full-screen"]').click();
  await expect(left).not.toBeInViewport();
  await expect(right).not.toBeInViewport();
  await expect(toolbar.getByRole('button').first()).toHaveAccessibleName('Open the menu');
  await expect(toolbar.getByRole('button').last()).toHaveAccessibleName('Open AI assistant');
  await attach(page, testInfo, 'dagboard-1440-full-view');
  await toolbar.getByRole('button', { name: 'Open the menu' }).click();
  await boxOf(left);
  await expect(toolbar.getByRole('button', { name: 'Open the menu' })).toHaveCount(0);

  // Both as they were once it ends
  await page.locator('[data-tour="dagboard-toolbar-full-screen"]').click();
  await boxOf(left);
  await boxOf(right);
});

test("at 390 px each drawer is a full-height sheet of the same width over the page, one at a time, which the scrim, Escape and a swipe close, and the sidebar's collapse button in place of a close button", async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await openSample(page, PRICES);
  const left = drawer(page, 'left');
  const right = drawer(page, 'right');
  const scrim = page.getByTestId('drawer-scrim');
  const header = page.locator('header').first();
  expect(await labels(header)).toEqual(['Open the menu', 'Go Home', 'Open AI assistant']);
  await expect(left).not.toBeInViewport();
  await attach(page, testInfo, 'dagboard-390');

  // The menu's sheet, from the left, over the header, and no handle
  await header.getByRole('button', { name: 'Open the menu' }).click();
  expect(await boxOf(left)).toEqual({ x: 0, y: 0, width: SHEET, height: PHONE.height });
  await expect(left.getByTestId('drawer-resizer')).toHaveCount(0);
  await expect(scrim).toBeVisible();
  await expect(left).toBeFocused();
  await attach(page, testInfo, 'menu-sheet-390');
  // No close button: the sidebar's collapse button, at its top, closes it, as on a wide screen it
  // collapses the sidebar, and gives the focus back to the menu button
  await expect(left.locator('.mantine-CloseButton-root')).toHaveCount(0);
  const collapse = left.getByRole('button', { name: 'Collapse the sidebar' });
  expect((await collapse.boundingBox())!.y).toBeLessThan(40);
  await collapse.click();
  await expect(left).not.toBeInViewport();
  await expect(scrim).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Open the menu' })).toBeFocused();
  await header.getByRole('button', { name: 'Open the menu' }).click();
  await boxOf(left);
  // The scrim closes it, from its strip beside the sheet
  await page.mouse.click(PHONE.width - 20, PHONE.height / 2);
  await expect(left).not.toBeInViewport();
  await expect(scrim).toHaveCount(0);

  // The assistant's, from the right, as wide, which Escape closes
  await header.getByRole('button', { name: 'Open AI assistant' }).click();
  expect(await boxOf(right)).toEqual({ x: PHONE.width - SHEET, y: 0, width: SHEET, height: PHONE.height });
  await expect(right).toBeFocused();
  await attach(page, testInfo, 'assistant-sheet-390');
  await page.keyboard.press('Escape');
  await expect(right).not.toBeInViewport();
  await expect(header.getByRole('button', { name: 'Open AI assistant' })).toBeFocused();

  // A swipe towards its edge closes each, and one along it doesn't
  for (const [side, toggle, outwards] of [
    ['left', 'Open the menu', -1],
    ['right', 'Open AI assistant', 1],
  ] as const) {
    await header.getByRole('button', { name: toggle }).click();
    const box = await boxOf(drawer(page, side));
    const [x, y] = [box.x + box.width / 2, 300];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 150, { steps: 6 });
    await page.mouse.up();
    await expect(drawer(page, side)).toBeInViewport({ ratio: 1 });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 100 * outwards, y + 10, { steps: 6 });
    await page.mouse.up();
    await expect(drawer(page, side)).not.toBeInViewport();
  }

  // A reload opens neither over the page
  await header.getByRole('button', { name: 'Open AI assistant' }).click();
  await boxOf(right);
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(left).not.toBeInViewport();
  await expect(right).not.toBeInViewport();
});
