// Learn more's pages in the app on the release: About, Keyboard shortcuts and Licences open
// from the sidebar's Learn more in the same tab, beside the sidebar, and Licences lists the release's
// licenses.txt, with the charting libraries it ships credited, opens a package on its licence's
// text, and finds a package by its source. The fixtures check that no request leaves the origin.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

/** Opens Learn more's `item` from the sidebar. */
async function fromLearnMore(page: Page, item: string): Promise<void> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Learn more' }).click();
  const link = page.getByRole('menuitem', { name: item });
  await expect(link).not.toHaveAttribute('target');
  await link.click();
}

test("Learn more's About, Keyboard shortcuts and Licences open as the app's own pages, beside the sidebar", async ({ page, context }) => {
  await page.goto('/~');
  await fromLearnMore(page, 'About dagboard.ai');
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { level: 1, name: 'About dagboard.ai' })).toBeVisible();
  await expect(page.getByTestId('about-version')).toHaveText(/^Version \S+/);
  await expect(page.getByTestId('sidebar')).toBeVisible();
  expect(context.pages()).toHaveLength(1);

  // About's own link to the shortcuts, which Learn more has too
  await page.getByRole('article').getByRole('link', { name: 'Keyboard shortcuts' }).click();
  await expect(page).toHaveURL(/\/shortcuts$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Keyboard shortcuts' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Search/ })).toBeVisible();

  await fromLearnMore(page, 'Licences');
  await expect(page).toHaveURL(/\/licences$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Third-party licences' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toContainText(['npm packages', 'Icon sets']);
  // The charting libraries the release ships are credited at the top, with TradingView's notice and
  // link whenever it ships lightweight-charts, and none when it ships neither
  const shipped = await (await page.request.get('/licenses.txt')).text();
  const charting = page.getByTestId('licences-charting');
  if (/^lightweight-charts \S+$/m.test(shipped)) {
    await expect(charting).toContainText('TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc.');
    await expect(charting.getByRole('link', { name: 'TradingView Lightweight Charts™' })).toHaveAttribute('href', 'https://www.tradingview.com/');
  } else if (!/^echarts \S+$/m.test(shipped)) {
    await expect(charting).toHaveCount(0);
  }
  const react = page.getByTestId('licence').filter({ has: page.getByText(/^react \d/) });
  await react.getByRole('button').click();
  await expect(react).toContainText('Copyright (c) Meta Platforms, Inc. and affiliates.');
  await page.getByTestId('licences-search').fill('pmndrs/zustand');
  await expect(page.getByTestId('licence').first()).toContainText('zustand');
  await expect(page.getByTestId('licence').filter({ hasNotText: 'zustand' })).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
});
