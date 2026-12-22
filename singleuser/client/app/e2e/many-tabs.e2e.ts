// Many tabs of the app at once: eight samples opened together, half of them on SciPy, each
// in its own tab of one browser, all compute with no brick failing, while the tabs' Python workers,
// which share the seats of the browser's Web Locks, never number more than one tab's pool may run.
// Before the seats, twenty tabs at once started dozens of workers, and SciPy's samples timed out or
// their tabs crashed.
import type { Page } from '@playwright/test';
import { computed, expect, sampleTest } from './fixtures.ts';

const SAMPLES = ['cluster-analysis', 'regression-diabetes', 'epidemic-model', 'correlation-tree', 'prices-and-indicators', 'log-monitoring', 'elo-ratings', 'home-solar'];

// The workers' seats the browser's tabs hold now, as Web Locks lists them
const heldSeats = (page: Page): Promise<number> =>
  page.evaluate(async () => ((await navigator.locks.query()).held ?? []).filter(({ name }) => name?.startsWith('mq-runtime-worker-seat-')).length);

sampleTest('samples opened together in many tabs all compute, on no more workers than one tab runs', { tag: '@daily' }, async ({ page, context }) => {
  sampleTest.setTimeout(900_000);
  await page.goto('/~');
  // One less than the cores, at most 3, as the pool's defaultWorkerLimit
  const seats = await page.evaluate(() => Math.max(1, Math.min(navigator.hardwareConcurrency - 1, 3)));
  let most = 0;
  const watching = setInterval(() => void heldSeats(page).then((held) => (most = Math.max(most, held)), () => {}), 250);
  try {
    const tabs = await Promise.all(SAMPLES.map(async (file) => {
      const tab = await context.newPage();
      await tab.goto(`/samples/${file}`);
      return tab;
    }));
    await Promise.all(tabs.map(async (tab, i) => {
      await tab.locator('#snapshot-shown').waitFor({ state: 'attached', timeout: 300_000 });
      await computed(tab, 600_000);
      await expect(tab.getByText("Couldn't compute the dagboard")).toHaveCount(0);
      // The banner of a brick that failed, whose text says why, such as a timeout
      const failed = tab.getByRole('alert').filter({ has: tab.locator('[data-tour="dagboard-error-details-button"]') });
      await expect.poll(() => failed.allInnerTexts(), { message: `${SAMPLES[i]}'s failed bricks` }).toEqual([]);
      await expect(tab.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
    }));
  } finally {
    clearInterval(watching);
  }
  expect(most).toBeGreaterThan(0);
  expect(most).toBeLessThanOrEqual(seats);
});
