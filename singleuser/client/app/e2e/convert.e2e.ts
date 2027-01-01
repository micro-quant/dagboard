// Conversions on the release, each in its own browser and a new, empty context: a
// notebook converted with the vendor's recorded answers, a public GitHub repo's folder that
// holds it, on a fake GitHub, a notebook and its data from the home's prompt, and a
// CSV file alone from it. The fixtures check that no request leaves the origin.
import { readFileSync } from 'node:fs';
import type { BrowserContextOptions, Page } from '@playwright/test';
import { CONVERSION, CSV_CONVERSION, CSV_DAGBOARD, CSV_PROMPT, CSV_REVENUE, DAGBOARD, fakeVendor, NOTEBOOK, REGIONAL, REPO, REPO_CONVERSION, SALES, UNITS, WEEK_REVENUE } from './conversion.ts';
import { computed, expect, GIT_HOSTS, test, widgets, type FakeAnswer, type FakeHosts } from './fixtures.ts';
import { KEY } from './helpers.ts';

test('a notebook converts with the vendor, and its dagboard imports and computes its total', async ({ page, browserName }) => {
  // The conversion's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's conversion would call the real vendor");
  const { keys, bodies } = await fakeVendor(page, CONVERSION);
  await page.goto('/~');
  // The welcome's chip
  await page.getByRole('button', { name: 'Upgrade a notebook' }).click();
  // An AI first, in the Set up AI dialog, whose Continue goes on to what to convert in the same dialog
  const setUpAi = page.getByRole('dialog', { name: 'Set up AI' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await setUpAi.locator('[data-way="dagboard-to-ai"]').click();
  await setUpAi.locator('input[type="password"]').fill(KEY);
  await setUpAi.getByRole('button', { name: 'Continue', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Convert a notebook or code' });
  await expect(modal).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await modal.locator('input[type="file"]:not([multiple])').setInputFiles(NOTEBOOK);
  await modal.locator('input[type="file"][multiple]').setInputFiles(SALES);
  await expect(modal.getByTestId('code-import-data')).toHaveText([/sales\.csv/]);
  await modal.getByRole('button', { name: 'Convert' }).click();

  // The review, before anything is saved
  await expect(modal.getByTestId('code-import-summary')).toHaveText('The weekly totals of one region.');
  await expect(modal.getByTestId('code-import-check')).toHaveText([/matched/]);
  await expect(modal.getByTestId('bundle-dagboard')).toHaveText([new RegExp(DAGBOARD)]);
  // The vendor got each request with the key, and the brick's run of the notebook's cells in the sixth
  expect(keys).toEqual(CONVERSION.map(() => KEY));
  expect(bodies[5]).toContain(WEEK_REVENUE);

  await modal.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dagboards/${encodeURIComponent(DAGBOARD)}`));
  await computed(page);
  await expect(widgets(page)).toContainText(UNITS);
});

// GitHub, for ada/reports, whose main branch holds the notebook and its data in its sales folder,
// with a notebook's checkpoint, which a project leaves out, and a README outside the folder
const REPORTS_COMMIT = 'e2e2'.repeat(10);
async function fakeReports(fakeHosts: FakeHosts): Promise<BrowserContextOptions> {
  const api = `${GIT_HOSTS[0]}/repos/ada/reports`;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  const json = (value: unknown, status = 200): FakeAnswer => ({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const files = new Map([
    ['README.md', Buffer.from('# Reports\n')],
    ['sales/sales_report.ipynb', readFileSync(NOTEBOOK)],
    ['sales/sales.csv', readFileSync(SALES)],
    ['sales/.ipynb_checkpoints/sales_report-checkpoint.ipynb', readFileSync(NOTEBOOK)],
  ]);
  return fakeHosts(GIT_HOSTS, ({ href: url, origin, pathname }, request) => {
    if (origin === GIT_HOSTS[1]) {
      const bytes = files.get(decodeURIComponent(pathname.slice(`/ada/reports/${REPORTS_COMMIT}/`.length)));
      return bytes ? { headers: cors, body: bytes } : { status: 404, headers: cors, body: '404: Not Found' };
    }
    if (request.method === 'OPTIONS') {
      return { status: 204, headers: cors, body: '' };
    } else if (url === `${api}/commits/main`) {
      return { headers: cors, body: REPORTS_COMMIT };
    } else if (url === `${api}/git/trees/${REPORTS_COMMIT}?recursive=1`) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length })) });
    }
    return json({ message: 'No commit found for SHA' }, 422);
  });
}

test("a public GitHub repo's folder converts with the vendor as a project, whose review names the repo and the commit, and its dagboard imports", async ({
  newContext,
  fakeHosts,
  browserName,
}) => {
  // The conversion's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's conversion would call the real vendor");
  const page = await (await newContext(await fakeReports(fakeHosts))).newPage();
  const { keys, bodies } = await fakeVendor(page, REPO_CONVERSION);
  await page.goto('/~');
  await page.getByRole('button', { name: 'Upgrade a notebook' }).click();
  const setUpAi = page.getByRole('dialog', { name: 'Set up AI' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await setUpAi.locator('[data-way="dagboard-to-ai"]').click();
  await setUpAi.locator('input[type="password"]').fill(KEY);
  await setUpAi.getByRole('button', { name: 'Continue', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Convert a notebook or code' });
  await modal.getByTestId('code-import-repo').fill(REPO.url);
  await modal.getByRole('button', { name: 'Convert' }).click();

  // The review names the folder, the repo and the commit, before anything is saved
  const source = modal.getByTestId('code-import-source');
  await expect(source).toHaveText(`Converted from the folder sales of github.com/ada/reports at main, commit ${REPORTS_COMMIT.slice(0, 7)}. Open it on GitHub`);
  await expect(source.getByRole('link')).toHaveAttribute('href', `https://github.com/ada/reports/tree/${REPORTS_COMMIT}/sales`);
  await expect(modal.getByTestId('code-import-summary')).toHaveText('The weekly totals of one region.');
  expect(keys).toEqual(REPO_CONVERSION.map(() => KEY));
  // The coordinator heard where the zip's files are from, and the specialist read the notebook from it
  expect(bodies[0]).toContain(
    `The zip holds the files of the folder sales of the GitHub repo github.com/ada/reports at main, commit ${REPORTS_COMMIT}, leaving out 1 hidden, generated or compiled file.`,
  );
  expect(bodies[3]).toContain('sales_report.ipynb');

  await modal.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dagboards/${encodeURIComponent(DAGBOARD)}`));
  await computed(page);
  await expect(widgets(page)).toContainText(UNITS);
});

/**
 * Picks `files` with the home's prompt's +, again until the prompt's chips show `first`: a pick
 * whose change event doesn't reach the app's prompt, as in Firefox, leaves the prompt with no file,
 * and the prompt keeps one file a name, so a pick that did reach it adds nothing the second time.
 */
async function pickFiles(page: Page, files: string[], first: string): Promise<void> {
  await expect(async () => {
    await page.locator('[data-prompt] input[type="file"]').setInputFiles(files);
    await expect(page.getByTestId('prompt-files')).toContainText(first, { timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
}

test("the home's prompt with a notebook and its data converts them in the assistant's panel on the draft, whose Review and import imports the dagboard", async ({
  page,
  browserName,
}) => {
  // The conversion's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's conversion would call the real vendor");
  const { keys } = await fakeVendor(page, CONVERSION);
  await page.goto('/~');
  const prompt = page.getByRole('textbox', { name: 'What do you want to dagboard?' });
  await prompt.fill('The weekly totals of one region');
  // The prompt's + picks the notebook and the data it reads
  await pickFiles(page, [NOTEBOOK, SALES], 'sales_report.ipynb');
  await expect(page.getByTestId('prompt-files')).toContainText('sales.csv');
  await prompt.press('Enter');

  // The draft, with the prompt and its files waiting in the panel, and Set up AI over it
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel).toContainText('The weekly totals of one region');
  await expect(panel.getByTestId('question-files')).toHaveText('sales_report.ipynbsales.csv');
  const dialog = page.getByRole('dialog', { name: 'Set up AI' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await dialog.locator('[data-way="dagboard-to-ai"]').click();
  await dialog.locator('input[type="password"]').fill(KEY);
  await dialog.getByRole('button', { name: 'Start building' }).click();

  // The conversion's steps in the panel, then its summary
  await expect(panel.getByTestId('conversion-summary')).toHaveText('The weekly totals of one region.');
  await expect(panel.getByTestId('conversion-operations').getByRole('listitem').first()).toBeVisible();
  expect(keys).toEqual(CONVERSION.map(() => KEY));
  await panel.getByRole('button', { name: 'Review and import' }).click();
  const modal = page.getByRole('dialog', { name: 'Convert a notebook or code' });
  await expect(modal.getByTestId('bundle-dagboard')).toHaveText([new RegExp(DAGBOARD)]);
  await modal.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dagboards/${encodeURIComponent(DAGBOARD)}`));
  await computed(page);
  await expect(widgets(page)).toContainText(UNITS);
});

test("the home's prompt with a CSV file alone converts it as one table with the prompt, of which the vendor gets the first rows, and its dagboard imports and computes", async ({
  page,
  browserName,
}) => {
  // The conversion's calls come from the monoserver's worker, which Playwright's WebKit doesn't route
  test.skip(browserName === 'webkit', "WebKit's conversion would call the real vendor");
  const { keys, bodies } = await fakeVendor(page, CSV_CONVERSION);
  await page.goto('/~');
  const prompt = page.getByRole('textbox', { name: 'What do you want to dagboard?' });
  await prompt.fill(CSV_PROMPT);
  await pickFiles(page, [REGIONAL], 'regional_sales.csv');
  await expect(page.getByTestId('prompt-vendor')).toContainText("gets the CSV file's columns and first 10 rows");
  await prompt.press('Enter');

  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Assistant' }) });
  await expect(panel.getByTestId('question-files')).toHaveText('regional_sales.csv');
  const dialog = page.getByRole('dialog', { name: 'Set up AI' });
  // The AI built into dagboard.ai, among the ways the dialog offers
  await dialog.locator('[data-way="dagboard-to-ai"]').click();
  await dialog.locator('input[type="password"]').fill(KEY);
  await dialog.getByRole('button', { name: 'Start building' }).click();

  await expect(panel.getByTestId('conversion-summary')).toHaveText("Next quarter's revenue by region, with the price's change as an input.");
  expect(keys).toEqual(CSV_CONVERSION.map(() => KEY));
  // The coordinator heard of the CSV file and the prompt, and the specialist got the table's first ten rows, to 2024-01-29, and no more
  expect(bodies[0]).toContain('Import the CSV file `regional_sales.csv`');
  expect(bodies[0]).toContain(CSV_PROMPT);
  expect(bodies[2]).toContain('regional_sales/regional_sales.csv');
  expect(bodies[2]).toContain('2024-01-29');
  expect(bodies[2]).not.toContain('2024-02-05');

  await panel.getByRole('button', { name: 'Review and import' }).click();
  const modal = page.getByRole('dialog', { name: 'Convert a notebook or code' });
  await expect(modal.getByTestId('bundle-dagboard')).toHaveText([new RegExp(CSV_DAGBOARD)]);
  await modal.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/dagboards/${encodeURIComponent(CSV_DAGBOARD)}`));
  await computed(page);
  await expect(widgets(page)).toContainText(CSV_REVENUE);
});
