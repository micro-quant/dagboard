// The samples on the release, each in its own browser and a new, empty context: each
// sample's recompute against its snapshot, with no brick failing,
// Portfolio and PnL's recompute with another fund, whose daily PnL brick has inputs that default to None,
// Positions lookup's Form looking up another manager for its bricks, table and Card,
// Log monitoring's range and Premier League 2023-24's team selected on their charts and tables,
// Elo ratings' and Expected goals' team selected in their tables, which their charts and tables follow,
// Personal health's Form logging a day, and a click on its chart picking the week its table shows,
// Inventory and reorder points' product selected in its table, whose stock its policy runs, and
// Call-centre staffing's day clicked on its chart, whose half hours its table shows,
// Survival analysis' subgroup selected in its table and Epidemic model's day clicked on its chart,
// Home solar's day clicked on its chart, whose hours its other chart shows,
// Delivery routes' van and Warehouse sites' warehouse selected in their tables,
// A-B test's day clicked on its chart and Cohort retention's channel selected in its table,
// Global temperature's decade clicked on its chart, Weather monitoring's day clicked on
// its chart, whose hours its other chart shows, Earthquakes' weeks selected on its chart,
// Grid carbon intensity's day clicked on its chart, and Income and life expectancy's and Income
// convergence's country selected in their tables. A sample saved with a change starts over
// from its dagboard's ⋯, as it ships. A sample with R bricks recomputes
// in Chromium only, as the release's webR runs there first. The fixtures check that no
// request leaves the origin.
import { SAMPLES } from '@microquant/samples';
import { computed, drawnSnapshot, expect, openSample, sampleTest, settledSnapshot, test, widgets } from './fixtures.ts';
import { PRICES, runsR } from './helpers.ts';

/** A heatmap's cell, as its accessible description gives it: its column, its row's index and its value. */
const CELL = /^\s*- 'img ".+, y: \d+, value: .+"'$/;

/**
 * The widgets' aria snapshot with each heatmap's cells sorted. A heatmap lists them in the order of
 * its points, which differs once new data has updated the chart, while each cell keeps its value.
 */
function withCellsSorted(snapshot: string): string {
  const lines = snapshot.split('\n');
  for (let start = 0; start < lines.length; start++) {
    let end = start;
    while (end < lines.length && CELL.test(lines[end]!)) end++;
    lines.splice(start, end - start, ...lines.slice(start, end).sort());
    start = end;
  }
  return lines.join('\n');
}

/** A widget's mark of the brick it waits on, "forecast() running" or "queued", while a run goes. */
const RUN_MARK = /^\s*- paragraph: (queued|[\w.]+\(\) running)$/;

/** The widgets' values in their aria snapshot: without the run's marks, and each heatmap's cells sorted. */
const valuesOf = (snapshot: string): string => withCellsSorted(snapshot.split('\n').filter((line) => !RUN_MARK.test(line)).join('\n'));

for (const sample of SAMPLES) {
  sampleTest(`${sample.id} recomputes to its snapshot's values, with no brick failing`, async ({ page, browserName }) => {
    sampleTest.skip(runsR(sample) && browserName !== 'chromium', "the release's webR runs in Chromium first");
    await openSample(page, sample.file);
    const snapshot = valuesOf(await settledSnapshot(widgets(page)));
    await computed(page);
    // A brick that fails, as one the library lacks does, fails the test here, by the alert's details
    // button, rather than as values that differ from the snapshot's
    await expect(page.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
    // Until they match: WebKit can still be drawing a chart or a grid's rows again, while two reads
    // half a second apart agree
    await expect.poll(async () => valuesOf(await drawnSnapshot(widgets(page))), { timeout: 30_000 }).toBe(snapshot);
  });
}

test("Portfolio and PnL recomputes with another fund, the daily PnL's brick among those that run again, with no error", async ({ page }) => {
  await openSample(page, 'portfolio-and-pnl');
  await computed(page);
  const pnl = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Daily PnL in 2025' });
  const alpha = await settledSnapshot(pnl);

  // pms.get_daily_pnl's strategy, substrategy and symbol default to None, which the DAG the
  // dagboard builds for the run leaves out, and the run gives back with the brick's other inputs
  await page.getByRole('combobox', { name: 'Fund' }).click();
  await page.getByRole('option', { name: 'BetaFund' }).click();
  await expect.poll(async () => valuesOf(await pnl.ariaSnapshot()), { timeout: 60_000 }).not.toBe(valuesOf(alpha));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Positions lookup's Form looks up another manager, whose positions the table and the Card show, and the Card steps through them", async ({ page }) => {
  await openSample(page, 'positions-lookup');
  await computed(page);
  const card = page.locator('[data-tour^="viz-widget-"]').filter({ has: page.getByTestId('card-row') });
  const table = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Positions' });
  const pnl = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Daily PnL in 2025' });
  const marketValue = card.locator('[data-field="market_value"] p').last();
  await expect(card.getByTestId('card-row')).toHaveText('Row 1 of 24');
  await expect(card.locator('h5')).toHaveText('AAPL');
  await expect(marketValue).toHaveText('2,806');
  const smith = await settledSnapshot(pnl);

  // The Form sends its record on Look up, and the bricks it feeds compute Johnson's positions and PnL
  await page.locator('[data-field="manager"] input').click();
  await page.getByRole('option', { name: 'Johnson' }).click();
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(marketValue).toHaveText('24,876');
  await expect(table.getByRole('gridcell', { name: '24,876', exact: true })).toBeVisible();
  await expect.poll(async () => valuesOf(await pnl.ariaSnapshot()), { timeout: 30_000 }).not.toBe(valuesOf(smith));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);

  // The Card's row picker steps through the positions
  await card.getByRole('button', { name: 'Next row' }).click();
  await expect(card.getByTestId('card-row')).toHaveText('Row 2 of 24');
  await expect(card.locator('h5')).toHaveText('GOOG');
});

test("Log monitoring's range selected on the error rate's chart filters the slowest endpoints and the failed requests to it", async ({ page }) => {
  await openSample(page, 'log-monitoring');
  await computed(page);
  const chart = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Error rate per window' });
  const endpoints = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Slowest endpoints' });
  const failed = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Failed requests' });
  // The whole log until a range is selected: its latest failed request is on its last day
  await expect(failed.getByRole('gridcell', { name: /^2025-06-04 / }).first()).toBeVisible();
  const whole = await settledSnapshot(endpoints);

  // A drag across the chart's first day selects it, and the bricks its Selected Range feeds run again
  const plot = (await chart.locator('[data-chart-plot]').boundingBox())!;
  const y = plot.y + plot.height / 2;
  await page.mouse.move(plot.x + plot.width * 0.02, y);
  await page.mouse.down();
  await page.mouse.move(plot.x + plot.width * 0.3, y, { steps: 8 });
  await page.mouse.up();
  await expect(failed.getByRole('gridcell', { name: /^2025-06-02 / }).first()).toBeVisible({ timeout: 60_000 });
  await expect(failed.getByRole('gridcell', { name: /^2025-06-0[34] / })).toHaveCount(0);
  await expect.poll(async () => valuesOf(await endpoints.ariaSnapshot()), { timeout: 30_000 }).not.toBe(valuesOf(whole));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Premier League 2023-24's team selected in the league table gets its matches and goal difference, and joins the points race", async ({ page }) => {
  await openSample(page, 'premier-league-2023-24');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('League table');
  const matches = viz("The team's matches");
  const difference = viz("The team's goal difference");
  const race = viz('Points race');
  // The leader's until a team is selected: Manchester City, who never play themselves
  await expect(difference).toContainText('Manchester City FC');
  await expect(matches.getByRole('gridcell', { name: 'Newcastle United FC', exact: true }).first()).toBeVisible();
  await expect(matches.getByRole('gridcell', { name: 'Manchester City FC', exact: true })).toHaveCount(0);
  await expect(race).not.toContainText('Newcastle United FC');

  await table.getByRole('gridcell', { name: 'Newcastle United FC', exact: true }).click();
  await expect(difference).toContainText('Newcastle United FC', { timeout: 60_000 });
  await expect(matches.getByRole('gridcell', { name: 'Manchester City FC', exact: true }).first()).toBeVisible();
  await expect(race).toContainText('Newcastle United FC');
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Elo ratings' team selected in the table joins the ratings' chart and gets its matches", async ({ page }) => {
  await openSample(page, 'elo-ratings');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('Ratings at the end');
  const chart = viz('Elo ratings through the season');
  const matches = viz("The team's matches");
  // The top-rated team's until one is selected: Manchester City, who never play themselves
  await expect(matches.getByRole('gridcell', { name: 'Burnley FC', exact: true }).first()).toBeVisible();
  await expect(matches.getByRole('gridcell', { name: 'Manchester City FC', exact: true })).toHaveCount(0);
  await expect(chart).not.toContainText('Luton Town FC');

  await table.getByRole('gridcell', { name: 'Luton Town FC', exact: true }).click();
  await expect(chart).toContainText('Luton Town FC', { timeout: 60_000 });
  await expect(matches.getByRole('gridcell', { name: 'Manchester City FC', exact: true }).first()).toBeVisible();
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Expected goals' team selected in the table gets its season's goals and xG", async ({ page }) => {
  await openSample(page, 'expected-goals');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('Teams by xG difference');
  const season = viz("The team's goals and xG");
  // The leader's until a team is selected
  await expect(season).toContainText('Manchester City FC goals');

  await table.getByRole('gridcell', { name: 'Arsenal FC', exact: true }).click();
  await expect(season).toContainText('Arsenal FC goals', { timeout: 60_000 });
  await expect(season).not.toContainText('Manchester City FC goals');
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Personal health's Form logs a day, which its week's table shows, and a click on the steps by week picks another week", async ({ page }) => {
  await openSample(page, 'personal-health');
  await computed(page);
  const days = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: "The week's days" });
  const steps = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Steps a day, by week' });
  // Nothing selected: the last week, from Monday, December 29
  await expect(days.getByRole('gridcell', { name: '2025-12-29', exact: true })).toBeVisible();
  await expect(days.getByRole('gridcell', { name: '4,710', exact: true })).toBeVisible();

  // The Form's day replaces the year's, and the bricks it feeds compute again. The field reads the
  // day in the browser's formats, US ones in Playwright's en-US browser
  await page.locator('[data-field="date"] input').fill('12/31/2025');
  await page.locator('[data-field="date"] input').press('Enter');
  await page.locator('[data-field="steps"] input').fill('20000');
  await page.getByRole('button', { name: 'Log the day' }).click();
  await expect(days.getByRole('gridcell', { name: '20,000', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(days.getByRole('gridcell', { name: '4,710', exact: true })).toHaveCount(0);

  // A click on a week's point picks it, and the table shows its seven days. The time axis runs from
  // the first week, from Monday, December 30, 2024, to the last, 52 weeks later, so the week from
  // Monday, June 2, 2025, is 22 weeks across the plot
  const plot = (await steps.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + (plot.width * 22) / 52, plot.y + plot.height / 2);
  await expect(days.getByRole('gridcell', { name: '2025-06-02', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(days.getByRole('gridcell', { name: '2025-12-29', exact: true })).toHaveCount(0);
  await expect(days.getByRole('gridcell', { name: /^2025-\d\d-\d\d$/ })).toHaveCount(7);
  // No night of that week met the sleep goal: its gauge says 0%, which its chart's description
  // says, with the gauge's scale, since it draws on a canvas. The gauge's unit tests place the label
  // in the chart
  const sleep = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Sleep goal met' });
  await expect(sleep.locator('[_echarts_instance_]')).toHaveAttribute('aria-label', 'Gauge: 0%, on a scale from 0 to 100.');
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Inventory and reorder points' product selected in the table gets its stock run through the year under its policy", async ({ page }) => {
  await openSample(page, 'inventory-and-reorder-points');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('Products by annual value');
  const stock = viz("The product's stock on hand");
  const year = viz("The product's year under its policy");
  // The product of highest annual value until one is selected
  await expect(stock).toContainText('Emulsion paint white, 10 l on hand');
  const paint = await settledSnapshot(year);

  await table.getByRole('gridcell', { name: 'Cordless drill 18 V', exact: true }).click();
  await expect(stock).toContainText('Cordless drill 18 V on hand', { timeout: 60_000 });
  await expect(stock).not.toContainText('Emulsion paint');
  await expect.poll(async () => valuesOf(await year.ariaSnapshot()), { timeout: 30_000 }).not.toBe(valuesOf(paint));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Call-centre staffing's day clicked on the agents' chart shows its half hours", async ({ page }) => {
  await openSample(page, 'call-centre-staffing');
  await computed(page);
  const agents = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Agents required by Erlang C' });
  const day = page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'The day selected' });
  // The busiest day until one is clicked: Monday
  await expect(day.getByRole('gridcell', { name: 'Mon 08:00', exact: true })).toBeVisible();

  // A click on the chart picks the day of the half hour under it. The time axis runs from Monday
  // 08:00 to Sunday 19:30, 155.5 hours, so Saturday's middle, 13:45, is 125.75 hours across
  const plot = (await agents.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + (plot.width * 125.75) / 155.5, plot.y + plot.height / 2);
  await expect(day.getByRole('gridcell', { name: 'Sat 08:00', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(day.getByRole('gridcell', { name: /^Mon / })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Survival analysis' subgroup selected in the table gets its curves and its arms compared", async ({ page }) => {
  await openSample(page, 'survival-analysis');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('The hazard ratio of the treatment by subgroup');
  const arms = viz('The arms compared');
  // All patients until a subgroup is selected
  await expect(arms.getByRole('gridcell', { name: '200', exact: true }).first()).toBeVisible();
  const all = await settledSnapshot(arms);

  await table.getByRole('gridcell', { name: '65 and over', exact: true }).click();
  await expect(arms.getByRole('gridcell', { name: '200', exact: true })).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => valuesOf(await arms.ariaSnapshot()), { timeout: 30_000 }).not.toBe(valuesOf(all));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Epidemic model's day clicked on the cases' chart shows the population on it", async ({ page }) => {
  await openSample(page, 'epidemic-model');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const cases = viz('Cases reported each day and the model fitted');
  const day = viz('The population on the day selected');
  // The peak until a day is clicked
  await expect(day.getByRole('gridcell', { name: 'Sun 23 Mar 2025', exact: true }).first()).toBeVisible();

  // A click on the chart picks the day under it: the time axis runs 150 days from February 1, so
  // nine tenths across is in mid-June
  const plot = (await cases.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.9, plot.y + plot.height / 2);
  await expect(day.getByRole('gridcell', { name: 'Sun 23 Mar 2025', exact: true })).toHaveCount(0, { timeout: 60_000 });
  await expect(day.getByRole('gridcell', { name: /Jun 2025$/ }).first()).toBeVisible();
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Home solar's day clicked on the year's chart shows its hours", async ({ page }) => {
  await openSample(page, 'home-solar');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const year = viz('The year day by day');
  const day = viz('The day selected, hour by hour');
  // The sunniest day, in July, until one is clicked
  const sunniest = await settledSnapshot(day);

  // A click on the chart picks the day under it: nineteen twentieths across the year is in December
  const plot = (await year.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.95, plot.y + plot.height / 2);
  await expect.poll(async () => valuesOf(await day.ariaSnapshot()), { timeout: 60_000 }).not.toBe(valuesOf(sunniest));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Delivery routes' van selected in the table gets its route stop by stop", async ({ page }) => {
  await openSample(page, 'delivery-routes');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const vans = viz('The vans: select one to see its route');
  const route = viz("The van's route, stop by stop");
  // The longest route until a van is selected: Van 1's, back at 11:10
  await expect(route.getByRole('gridcell', { name: 'Van 1', exact: true }).first()).toBeVisible();
  await expect(route.getByRole('gridcell', { name: '11:10', exact: true })).toBeVisible();

  await vans.getByRole('gridcell', { name: 'Van 3', exact: true }).click();
  await expect(route.getByRole('gridcell', { name: '36 Park Avenue', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(route.getByRole('gridcell', { name: 'Van 1', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Warehouse sites' warehouse selected in the table gets its towns, farthest first", async ({ page }) => {
  await openSample(page, 'warehouse-sites');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const sites = viz('The warehouses k-medians places');
  const towns = viz("The warehouse's towns, farthest first");
  // The busiest warehouse until one is selected: W1, whose farthest town is Fairstead
  await expect(towns.getByRole('gridcell', { name: 'Fairstead', exact: true })).toBeVisible();

  await sites.getByRole('gridcell', { name: 'W3', exact: true }).click();
  await expect(towns.getByRole('gridcell', { name: 'Newwick', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(towns.getByRole('gridcell', { name: 'Fairstead', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("A-B test's day clicked on the conversion chart shows the result had the test stopped then", async ({ page }) => {
  await openSample(page, 'ab-test');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const rates = viz('Conversion rate so far');
  const result = viz('The result up to the day selected');
  // Every day until one is clicked: B wins
  await expect(result.getByRole('gridcell', { name: '28', exact: true }).first()).toBeVisible();
  await expect(result).toContainText('B converts better');

  // A click on the chart picks the day under it: a quarter across the four weeks is in the first
  const plot = (await rates.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.15, plot.y + plot.height / 2);
  await expect(result.getByRole('gridcell', { name: '28', exact: true })).toHaveCount(0, { timeout: 60_000 });
  await expect(result).toContainText('No difference');
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("Cohort retention's channel selected in the table gets its cohorts and its value", async ({ page }) => {
  await openSample(page, 'cohort-retention');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('Channels by lifetime value');
  const value = viz("The channel's subscribers");
  // All channels until one is selected
  await expect(value.getByRole('gridcell', { name: 'All channels', exact: true })).toBeVisible();

  await table.getByRole('gridcell', { name: 'Referral', exact: true }).click();
  await expect(value.getByRole('gridcell', { name: 'Referral', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(value.getByRole('gridcell', { name: '€15.00', exact: true })).toBeVisible();
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Global temperature's decade clicked on the decades' chart shows its months against the baseline", async ({ page }) => {
  await openSample(page, 'global-temperature');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const decades = viz("Each decade's mean against the baseline");
  const decade = viz('The decade selected against the baseline');
  // The last decade until one is clicked
  await expect(decade.getByRole('gridcell', { name: 'Mean of the 2020s (°C)', exact: true })).toBeVisible();

  // A click on the chart picks the decade nearest it: the columns run from the 1880s to the 2020s,
  // so three sevenths across is the 1940s. The chart is below the fold.
  await decades.locator('[data-chart-plot]').scrollIntoViewIfNeeded();
  const plot = (await decades.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + (plot.width * 3) / 7, plot.y + plot.height / 2);
  await expect(decade.getByRole('gridcell', { name: 'Mean of the 1940s (°C)', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(decade.getByRole('gridcell', { name: 'Mean of the 2020s (°C)', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Weather monitoring's day clicked on the temperatures' chart shows its hours", async ({ page }) => {
  await openSample(page, 'weather-monitoring');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const days = viz("Each day's highest and lowest");
  const hours = viz('The day selected, hour by hour');
  // The day picked, July 2, until one is clicked
  const picked = await settledSnapshot(hours);

  // A click on the chart picks the day under it: a tenth across the 37 days is in early June
  const plot = (await days.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.1, plot.y + plot.height / 2);
  await expect.poll(async () => valuesOf(await hours.ariaSnapshot()), { timeout: 60_000 }).not.toBe(valuesOf(picked));
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Earthquakes' weeks selected on the weekly chart are fitted alone", async ({ page }) => {
  await openSample(page, 'earthquakes');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const weeks = viz('Earthquakes each week, by magnitude');
  const fit = viz('The fit: the b-value');
  // Every week until some are selected
  await expect(fit.getByRole('gridcell', { name: 'Earthquakes in the 53 weeks from Dec 30, 2024', exact: true })).toBeVisible();

  // A drag across the chart from July to September selects those weeks: Kamchatka's aftershocks
  const plot = (await weeks.locator('[data-chart-plot]').boundingBox())!;
  const y = plot.y + plot.height / 2;
  await page.mouse.move(plot.x + plot.width * 0.56, y);
  await page.mouse.down();
  await page.mouse.move(plot.x + plot.width * 0.68, y, { steps: 8 });
  await page.mouse.up();
  await expect(fit.getByRole('gridcell', { name: /^Earthquakes in the \d+ weeks from (Jul|Aug) \d+, 2025$/ })).toBeVisible({ timeout: 60_000 });
  await expect(fit.getByRole('gridcell', { name: 'Earthquakes in the 53 weeks from Dec 30, 2024', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Grid carbon intensity's day clicked on the daily chart shows its half hours and runs", async ({ page }) => {
  await openSample(page, 'grid-carbon-intensity');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const days = viz("Each day's carbon intensity");
  const day = page.locator('[data-tour^="viz-widget-"]').filter({ has: page.getByRole('heading', { name: 'The day selected', exact: true }) });
  // The day shifting saves most on until one is clicked
  await expect(day.getByRole('gridcell', { name: 'Mean on Wed 8 Jan 2025, g/kWh', exact: true })).toBeVisible();

  // A click on the chart picks the day under it: three fifths across the four weeks is in late January
  const plot = (await days.locator('[data-chart-plot]').boundingBox())!;
  await page.mouse.click(plot.x + plot.width * 0.6, plot.y + plot.height / 2);
  await expect(day.getByRole('gridcell', { name: /^Mean on \w+ 2\d Jan 2025, g\/kWh$/ })).toBeVisible({ timeout: 60_000 });
  await expect(day.getByRole('gridcell', { name: 'Mean on Wed 8 Jan 2025, g/kWh', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Income and life expectancy's country selected in the table gets its years against its income", async ({ page }) => {
  await openSample(page, 'income-and-life-expectancy');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('The countries that live longest for their income first');
  const gain = viz('Its gain, and where it came from');
  // India until one is selected
  await expect(gain.getByRole('gridcell', { name: 'India in 1990', exact: true })).toBeVisible();

  await table.getByRole('gridcell', { name: 'Solomon Islands', exact: true }).click();
  await expect(gain.getByRole('gridcell', { name: 'Solomon Islands in 1990', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(gain.getByRole('gridcell', { name: 'India in 1990', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

sampleTest("Income convergence's country selected in the table gets its catching up", async ({ page }) => {
  await openSample(page, 'income-convergence');
  await computed(page);
  const viz = (title: string) => page.locator('[data-tour^="viz-widget-"]').filter({ hasText: title });
  const table = viz('The countries, fastest growing first');
  const catchUp = page.locator('[data-tour^="viz-widget-"]').filter({ has: page.getByRole('heading', { name: 'Catching up', exact: true }) });
  // India until one is selected
  await expect(catchUp.getByRole('gridcell', { name: 'India: growth a year, %', exact: true })).toBeVisible();

  await table.getByRole('gridcell', { name: 'China', exact: true }).click();
  await expect(catchUp.getByRole('gridcell', { name: 'China: growth a year, %', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(catchUp.getByRole('gridcell', { name: 'India: growth a year, %', exact: true })).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
});

test("a sample saved with a change starts over from its dagboard's ⋯ once confirmed, and shows as it ships", async ({ page }) => {
  await openSample(page, PRICES);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  const edit = page.locator('[data-tour="dagboard-toolbar-edit"]');
  const chart = page.locator('[data-tour^="viz-widget-"]').first();
  const title = chart.getByRole('heading', { level: 4 }).first();
  const label = (await title.innerText()).trim();

  // The chart's label changed, and saved
  await edit.click();
  // The chart's pencil, named by its label
  await chart.getByRole('button', { name: `Edit ${label}`, exact: true }).click();
  const editor = page.getByRole('dialog').filter({ has: page.locator('[data-tour="node-editor-save-button"]') });
  await editor.getByPlaceholder('Label').fill(`${label} (changed)`);
  await editor.locator('[data-tour="node-editor-save-button"]').click();
  const unsaved = page.getByRole('group', { name: 'Unsaved changes' });
  await unsaved.getByRole('button', { name: 'Save' }).click();
  await page.locator('[data-tour="save-dashboard-form-save-button"]').click();
  await expect(unsaved).toHaveCount(0);
  await page.reload();
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  await expect(title).toHaveText(`${label} (changed)`);

  // Start over asks first, then puts the sample back as it ships, on the same page
  await page.locator('[data-tour="dagboard-toolbar-more"]').click();
  await page.locator('[data-tour="dagboard-more-start-over"]').click();
  const confirm = page.getByRole('dialog', { name: 'Start Prices and indicators over?' });
  await confirm.getByRole('button', { name: 'Start over' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(title).toHaveText(label);
  await expect(page).toHaveURL(/\/dagboards\/Prices%20and%20indicators(\?|$)/);
  // And so it stays
  await page.reload();
  await expect(title).toHaveText(label);
});
