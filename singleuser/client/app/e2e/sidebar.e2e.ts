// The sidebar on the release, each in its own browser and a new, empty context: the
// sidebar on every page with what was opened last and its rail, and the phone's
// header from 360 to 430 px wide, whose menu opens the sidebar as its drawer. The fixtures
// check that no request leaves the origin.
import { expect, openSample, test } from './fixtures.ts';
import { PRICES } from './helpers.ts';

test("the sidebar is on every page, lists the dagboard and the brick opened last, and collapses to a rail that a reload keeps", async ({ page }) => {
  // A first visit: nothing opened yet, and no AI linked
  await page.goto('/~');
  const sidebar = page.getByTestId('sidebar');
  const rail = page.getByTestId('sidebar-rail');
  // In the header's place
  await expect(page.locator('header')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  // One group per kind, each with its favorites then the ones opened last, and none for a kind with neither
  const dagboards = sidebar.getByRole('region', { name: 'Dagboards', exact: true });
  const bricks = sidebar.getByRole('region', { name: 'Bricks', exact: true });
  await expect(dagboards).toContainText('None yet.');
  await expect(bricks).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: /^Set up AI/ })).toContainText('Not set up');

  // A sample's dagboard and a library's brick, opened, each with the rail, and the toolbar's or the
  // brick's top bar ending with the header's assistant, and no main menu, since the sidebar is the
  // one menu
  await openSample(page, PRICES);
  await expect(rail).toBeVisible();
  await expect(sidebar).toHaveCount(0);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await expect(toolbar.getByRole('button').last()).toHaveAccessibleName('Open AI assistant');
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  await expect(page.getByText('txt.uppercase', { exact: true }).first()).toBeVisible();
  await expect(rail).toBeVisible();
  const bar = page.getByTestId('brick-bar');
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  await expect(bar.getByRole('button', { name: 'Open AI assistant' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  // The rail's Samples loads the gallery, the site's page
  await rail.getByRole('link', { name: 'Samples' }).click();
  await expect(page).toHaveURL(/\/samples\/$/);
  await expect(page.locator('li.card').first()).toBeVisible();
  await page.goto('/~');
  await expect(dagboards.getByRole('link')).toHaveText(['Prices and indicators']);
  await expect(bricks.getByRole('link', { name: 'txt.uppercase' })).toHaveCount(1);

  // Learn more links the site's docs and legal pages, which the release carries, in this tab,
  // from a menu that opens upwards, as wide as it
  await sidebar.getByRole('button', { name: 'Learn more' }).click();
  const learnMore = (await sidebar.getByRole('button', { name: 'Learn more' }).boundingBox())!;
  const menu = (await page.getByRole('menu').boundingBox())!;
  expect(menu.y + menu.height).toBeLessThanOrEqual(learnMore.y);
  expect(Math.abs(menu.width - learnMore.width)).toBeLessThan(1);
  await expect(page.getByRole('menuitem', { name: 'Docs' })).toHaveAttribute('href', '/docs/');
  await expect(page.getByRole('menuitem', { name: 'Terms of Service' })).toHaveAttribute('href', '/legal/terms/');
  await page.keyboard.press('Escape');

  // The brick opens in the same tab, with the rail
  await bricks.getByRole('link', { name: 'txt.uppercase' }).click();
  // At its library's page, the default source's that holds brickutils
  await expect(page).toHaveURL(/\/brickutils\/bricks\/txt\.uppercase$/);
  await expect(rail).toBeVisible();

  // The rail, which a reload keeps, until expanded; the sidebar has no close button, so it's open
  // or the rail
  await page.goto('/~');
  await expect(page.locator('[data-drawer="left"] .mantine-CloseButton-root')).toHaveCount(0);
  await sidebar.getByRole('button', { name: 'Collapse the sidebar' }).click();
  await expect(rail).toBeVisible();
  await page.reload();
  await expect(rail).toBeVisible();
  await rail.getByRole('button', { name: 'Dagboards', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Prices and indicators' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('header')).toHaveCount(0);
  await rail.getByRole('button', { name: 'Expand the sidebar' }).click();
  await expect(sidebar).toBeVisible();

  // The gear opens Settings
  await sidebar.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
});

test("on a phone, 360 to 430 px wide, the header has the menu, the whole logo and the assistant, with nothing overlapping, and the menu opens the sidebar as its sheet", async ({ page }) => {
  // A page other than the home, which the sheet's Home link leaves, and with the assistant, as a
  // brick's is. Opened on a phone, where its sidebar is the menu's sheet, not the rail
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  // Once the sidebar is the left drawer's: before, the shell has its own header, whose logo WebKit draws wider than its link
  await expect(page.getByTestId('sidebar')).toBeAttached();
  const header = page.locator('header');
  const parts = [header.getByRole('button', { name: 'Open the menu' }), header.getByRole('link', { name: 'Go Home' }), header.getByRole('button', { name: 'Open AI assistant' })];
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(parts[2]!).toBeVisible();
    // Search is the sidebar's
    await expect(header.getByRole('textbox')).toHaveCount(0);
    // The logo loaded, which Firefox can still be loading as the header shows it
    await expect.poll(() => parts[1]!.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const boxes = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
    // In a row, inside the screen, each clear of the next
    expect(boxes[0]!.x).toBeGreaterThanOrEqual(0);
    expect(boxes[2]!.x + boxes[2]!.width, `${width} px`).toBeLessThanOrEqual(width);
    for (let i = 1; i < boxes.length; i++) {
      expect(boxes[i - 1]!.x + boxes[i - 1]!.width, `${width} px`).toBeLessThanOrEqual(boxes[i]!.x);
    }
    // The whole logo, not cut by its link
    const logo = (await parts[1]!.locator('img').boundingBox())!;
    expect(logo.x + logo.width).toBeLessThanOrEqual(boxes[1]!.x + boxes[1]!.width + 0.5);
  }

  // The sheet is the sidebar, with its collapse button in place of a close button, which
  // a link closes
  await page.setViewportSize({ width: 390, height: 800 });
  await parts[0]!.click();
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId('sidebar-rail')).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: 'Collapse the sidebar' })).toBeVisible();
  await expect(page.locator('[data-drawer="left"] .mantine-CloseButton-root')).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: 'Make', exact: true })).toBeVisible();
  await sidebar.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(/\/~$/);
  await expect(header.getByRole('button', { name: 'Open the menu' })).toBeVisible();
  await expect(sidebar).not.toBeInViewport();
});
