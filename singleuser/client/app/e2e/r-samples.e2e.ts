// The samples with R bricks on the release, in Chromium, as the release's webR runs there
// first: each opens from the gallery, the site's static page, which requests no webR file, on its snapshot while webR's files
// are held back, so its first render waits on none, and webR loads to compute it; Forecast with
// ARIMA forecasts again for another horizon; Regression with R's glm fits without the car selected in
// its table; Forecast in Python and R's graph names each brick's language, and its R and Python
// bricks all compute, again with another baseline; and on R's recommended packages, Growth
// by child with R's nlme fits an intercept by child alone, and Survival in Python and R's Cox model
// takes Breslow's ties, as Python's. The fixtures check that no request leaves the origin.
import { SAMPLES } from '@microquant/samples';
import type { Page, Request } from '@playwright/test';
import { computed, expect, openSample, test } from './fixtures.ts';
import { isWebR, runsR, showView } from './helpers.ts';

const viz = (page: Page, title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });

const noError = async (page: Page) => {
  await expect(page.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
};

test.describe('R samples', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "the release's webR runs in Chromium first");
  test.describe.configure({ timeout: 300_000 });

  test('are the R samples the index lists', () => {
    expect(SAMPLES.filter(runsR).map(({ id }) => id)).toEqual([
      'Forecast with ARIMA', "Regression with R's glm", 'Forecast in Python and R', "Growth by child with R's nlme", 'Survival in Python and R',
    ]);
  });

  for (const sample of SAMPLES.filter(runsR)) {
    test(`${sample.id} opens from the gallery on its snapshot before any webR file, and webR loads to compute it`, async ({ page }) => {
      // webR's files wait until the snapshot shows
      const requested: string[] = [];
      page.context().on('request', (request: Request) => requested.push(request.url()));
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let holding = 0;
      await page.context().route((url) => isWebR(url.href), async (route) => {
        holding++;
        await held;
        await route.fallback();
      });
      // The gallery, the site's static page in the release
      await page.goto('/samples/');
      const card = page.locator('li.card').filter({ has: page.getByRole('heading', { name: sample.id, exact: true }) });
      await expect(card).toBeVisible();
      if (sample.tags.includes('Python and R')) {
        await expect(card).toContainText('Python and R');
      }
      expect(requested.filter(isWebR)).toEqual([]);

      await card.getByRole('link').click();
      await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
      await expect(page.locator('[data-tour^="viz-widget-"]').first()).toBeVisible();
      release();

      await computed(page, 240_000);
      await noError(page);
      expect(requested.filter(isWebR).length).toBeGreaterThan(0);
      expect(holding).toBeGreaterThan(0);
    });
  }

  test('Forecast with ARIMA forecasts again for another horizon', async ({ page }) => {
    await openSample(page, 'forecast-with-arima');
    await computed(page, 240_000);
    // The table draws only the rows in view, which the two horizons share, so the check scrolls to
    // its end: the series ends in Dec 1960, so 12 months end in Dec 1961, and 24 in Dec 1962
    const table = viz(page, 'The forecast, month by month');
    const lastMonth = (month: RegExp) => async () => {
      await table.locator('.mantine-ScrollArea-viewport').last().evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(table.getByRole('gridcell', { name: month })).toBeVisible({ timeout: 2_000 });
    };
    await expect(lastMonth(/^Dec 01 1961/)).toPass({ timeout: 30_000 });
    const horizon = page.getByRole('textbox', { name: 'Months to forecast' });
    await horizon.fill('24');
    await horizon.press('Enter');
    await expect(lastMonth(/^Dec 01 1962/)).toPass({ timeout: 120_000 });
    await noError(page);
  });

  test("Regression with R's glm fits without the car selected in its table", async ({ page }) => {
    await openSample(page, 'regression-with-glm');
    await computed(page, 240_000);
    const fit = viz(page, 'How well it fits');
    await expect(fit.getByRole('gridcell', { name: '32', exact: true })).toBeVisible();
    await viz(page, 'The cars: select rows').getByRole('gridcell', { name: 'Mazda RX4', exact: true }).click();
    await expect(fit.getByRole('gridcell', { name: '31', exact: true })).toBeVisible({ timeout: 120_000 });
    await noError(page);
  });

  test("Forecast in Python and R's graph names each brick's language, and its R and Python bricks compute", async ({ page }) => {
    await openSample(page, 'forecast-in-python-and-r');
    await computed(page, 240_000);
    await showView(page, 'Split');
    const graph = page.locator('[data-tour="dagboard-graph"]');
    const bricks = graph.locator('[data-tour="graph-node"][data-kind="function"]');
    await expect(bricks).toHaveCount(4);
    // Its description starts with its language, before what a click on it shows
    await expect(bricks.and(page.locator('[aria-description^="in R,"]'))).toHaveCount(1);
    await expect(bricks.and(page.locator('[aria-description^="in Python,"]'))).toHaveCount(3);
    await expect(bricks.and(page.locator('[data-run-state="done"]'))).toHaveCount(4);

    // Another baseline: Python's bricks compute again, with R's forecast
    const metrics = viz(page, 'Errors on the holdout');
    await expect(metrics.getByRole('gridcell', { name: 'ARIMA', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Python baseline' }).click();
    await page.getByRole('option', { name: 'Seasonal naive' }).click();
    await expect(metrics.getByRole('gridcell', { name: 'Seasonal naive', exact: true })).toBeVisible({ timeout: 120_000 });
    await expect(metrics.getByRole('gridcell', { name: 'R', exact: true })).toBeVisible();
    await noError(page);
  });

  test("Growth by child with R's nlme fits an intercept by child alone", async ({ page }) => {
    await openSample(page, 'growth-with-nlme');
    await computed(page, 240_000);
    const random = viz(page, 'Random effects');
    await expect(random.getByRole('gridcell', { name: 'age', exact: true })).toBeVisible();
    const varying = page.getByRole('textbox', { name: 'Effects that vary by child' });
    await varying.fill('1');
    await varying.press('Enter');
    await expect(random.getByRole('gridcell', { name: 'age', exact: true })).toHaveCount(0, { timeout: 120_000 });
    await expect(random.getByRole('gridcell', { name: 'Residual', exact: true })).toBeVisible();
    await noError(page);
  });

  test("Survival in Python and R's Cox model takes Breslow's ties, which give Python's hazard ratio", async ({ page }) => {
    await openSample(page, 'survival-in-python-and-r');
    await computed(page, 240_000);
    await expect(viz(page, 'Python: the arms compared').getByRole('gridcell', { name: '0.57 (0.44 to 0.73)', exact: true })).toBeVisible();
    const hazards = viz(page, "R: the Cox model's hazard ratios");
    await expect(hazards.getByRole('gridcell', { name: '0.567', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: "R's Cox model: its ties" }).click();
    await page.getByRole('option', { name: 'breslow' }).click();
    await expect(hazards.getByRole('gridcell', { name: '0.568', exact: true })).toBeVisible({ timeout: 120_000 });
    await noError(page);
  });
});
