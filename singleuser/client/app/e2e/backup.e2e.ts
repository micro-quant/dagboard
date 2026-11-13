// The workspace's download on the release, in each browser and a new, empty context: Download
// workspace, in Settings' Storage, downloads the workspace as a .zip named for the day, whose files
// name runtimes as the user reads them and no stored id. It's the app's one zip of the workspace:
// Settings offers no export, restore or import, and Add a source no .zip, since a workspace comes
// back from the folder or repo it's kept in. The fixtures check that no request leaves the origin.
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { expect, openSample, test } from './fixtures.ts';
import { downloadWorkspace, openSettings, PRICES } from './helpers.ts';

test("the workspace downloads from Settings' Storage as a .zip of its files, and nothing imports one", async ({ page }, testInfo) => {
  await openSample(page, PRICES);
  await page.goto('/dagboards');
  await openSettings(page, 'sidebar');
  const storage = page.getByTestId('settings-section');
  await expect(storage.getByTestId('storage-choice')).toBeVisible();
  await expect(storage.getByRole('group', { name: 'Download workspace' })).toBeVisible();
  for (const name of ['Export workspace', 'Restore from a backup', 'Import from a repo or folder…']) {
    await expect(storage.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(page.getByRole('dialog', { name: 'Settings' }).locator('input[type="file"]')).toHaveCount(0);
  // Add a source's places are repos, folders and drives, and none a .zip
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  await page.getByTestId('settings-section').getByTestId('add-workspace-source').click();
  const adding = page.getByRole('dialog', { name: 'Add a source' });
  await adding.getByTestId('source-place').click();
  const places = await page.getByRole('option').allTextContents();
  expect(places.length).toBeGreaterThan(0);
  expect(places.filter((place) => /zip/i.test(place))).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(adding.locator('input[type="file"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(adding).toHaveCount(0);
  await page.keyboard.press('Escape');

  const download = await downloadWorkspace(page);
  expect(download.suggestedFilename()).toMatch(/^workspace-\d{4}-\d{2}-\d{2}\.zip$/);
  const bundle = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(bundle);
  // Its files name runtimes as the user reads them, and no stored id
  const files = unzipSync(readFileSync(bundle));
  expect(files['dagboards/Prices and indicators.dgb']).toBeDefined();
  const lock = JSON.parse(new TextDecoder().decode(files['.dagboard/lock.json'])) as { runtimes: { id: string }[] };
  expect(lock.runtimes.map(({ id }) => id)).toContain('microquant/pyodide');
  for (const [path, bytes] of Object.entries(files)) {
    expect(new TextDecoder().decode(bytes), path).not.toMatch(/_private|_root/);
  }
});
