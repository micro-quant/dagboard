// The sidebar's favorites, in a browser, mixed with the recent ones as they are by
// default: a dagboard starred from its toolbar shows first under Dagboards at once, starred, in the
// sidebar and the rail's menu, opens from there, and is still a favorite after a reload; its row's
// star, which a favorite shows all the time where the group lists other ones too, takes it out, and
// it's back among the recent ones, whose stars show with the pointer on the row, or always where
// the browser can't hover. A brick starred from its editor's bar shows first under Bricks.
import { expect, openSample, test, withDefaultSources } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const PRICES_NAME = 'Prices and indicators';
const BRICK = 'txt.uppercase';
const OTHER = 'cast.float_to_int';
const WIDE = { width: 1440, height: 900 };

test("a dagboard starred from its toolbar shows first under Dagboards, starred, opens from there, stays after a reload, and its row's star unstars it", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openSample(page, PRICES);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await toolbar.getByRole('button', { name: 'Add to favorites', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Remove from favorites', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // A dagboard's page has the rail, whose Dagboards menu lists it with a favorite's star
  const rail = page.getByTestId('sidebar-rail');
  await rail.getByRole('button', { name: 'Dagboards', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText([PRICES_NAME]);
  await expect(page.getByRole('menuitem').getByRole('img', { name: 'Favorite' })).toHaveCount(1);
  await page.keyboard.press('Escape');

  // The home has the sidebar open: Dagboards lists it, and no Favorites group
  await page.goto('/');
  const sidebar = page.getByTestId('sidebar');
  const dagboards = sidebar.getByRole('region', { name: 'Dagboards', exact: true });
  await expect(dagboards.getByRole('link')).toHaveText([PRICES_NAME]);
  await expect(sidebar.getByRole('region', { name: 'Favorites' })).toHaveCount(0);
  await page.reload();
  await expect(dagboards.getByRole('link')).toHaveText([PRICES_NAME]);

  // It opens from there, starred
  await dagboards.getByRole('link', { name: PRICES_NAME }).click();
  await expect(page).toHaveURL(/\/dagboards\//);
  await expect(toolbar).toContainText(PRICES_NAME);
  await expect(toolbar.getByRole('button', { name: 'Remove from favorites', exact: true })).toBeVisible();

  // A favorite's star shows all the time, as Dagboards lists the recent ones too, and takes it out.
  // Then it's a recent one, whose star shows with the pointer on the row. The pointer is where the
  // link was clicked, so it moves away first. Where the browser says it can't hover, as headless
  // Firefox does, the star shows all the time
  await page.goto('/');
  await page.mouse.move(WIDE.width / 2, WIDE.height / 2);
  const unstar = dagboards.getByRole('button', { name: `Remove ${PRICES_NAME} from favorites` });
  await expect(unstar).toHaveCSS('opacity', '1');
  await unstar.click();
  const star = dagboards.getByRole('button', { name: `Add ${PRICES_NAME} to favorites` });
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await expect(dagboards.getByRole('link')).toHaveText([PRICES_NAME]);
  // Nor the focus, which the click left on it, and which shows it too
  await page.mouse.move(WIDE.width / 2, WIDE.height / 2);
  await star.blur();
  const hovers = await page.evaluate(() => matchMedia('(hover: hover)').matches);
  await expect(star).toHaveCSS('opacity', hovers ? '0' : '1');
  await dagboards.getByRole('link', { name: PRICES_NAME }).hover();
  await expect(star).toHaveCSS('opacity', '1');
});

test("a brick starred from its editor's bar, beside its name, shows first under Bricks, starred, ahead of one opened after it", async ({ page }) => {
  await page.setViewportSize(WIDE);
  const bar = page.getByTestId('brick-bar');
  await page.goto(`/microquant/brickutils/bricks/${BRICK}`);
  await expect(bar).toContainText(`Your bricks/${BRICK}`);
  await bar.getByRole('button', { name: 'Add to favorites', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Remove from favorites', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // Another brick opened after it, which would come first among the recent ones
  await page.goto(`/microquant/brickutils/bricks/${OTHER}`);
  await expect(bar).toContainText(`Your bricks/${OTHER}`);
  await expect(bar.getByRole('button', { name: 'Add to favorites', exact: true })).toHaveAttribute('aria-pressed', 'false');

  await page.goto('/');
  const bricks = page.getByTestId('sidebar').getByRole('region', { name: 'Bricks', exact: true });
  // Each row names the source it's in where the release has default sources, which hold brickutils
  const rows = withDefaultSources() ? [`${BRICK}brickutils`, `${OTHER}brickutils`] : [BRICK, OTHER];
  await expect(bricks.getByRole('link')).toHaveText(rows);
  await expect(bricks.getByRole('button', { name: `Remove ${BRICK} from favorites` })).toHaveAttribute('aria-pressed', 'true');
  await expect(bricks.getByRole('button', { name: `Add ${OTHER} to favorites` })).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(bricks.getByRole('link')).toHaveText(rows);
});
