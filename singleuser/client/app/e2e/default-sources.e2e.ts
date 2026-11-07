// The default sources, on a release built with APP_DEFAULT_SOURCES=on, which `APP_DEFAULT_SOURCES=on
// npm run e2e` builds; on any other release, the tests of the sources themselves are skipped. A new
// workspace lists brickutils and the samples as default sources in Settings' Sources, at the release
// the app pins, read-only, with no Remove, and no built-in library beside them. A Python sample of
// the samples' source opens in it, read-only, from its row, and computes with no brick failing, and,
// once the release is installed, again after an offline reload. A library's brick opens at
// /<library>/bricks/<module.path>, read-only, where its earlier /microquant/<library>/bricks/<module.path>
// redirects, and the sidebar lists it there.
//
// The dagboards that name the libraries' bricks, on both releases: by their stored ids,
// _root.lib/<library>/<module.path>, a dagboard the browser keeps, which a sample's format 1 bundle
// brings in, and an earlier release's backup, in format 1's layout in the folder the workspace is
// then kept in; and by the references files hold, <library>/<module.path>, a folder's .dgb, added
// as a source, and a repo's, opened from its link. Each opens and computes with no brick failing.
// With the default sources, no window asks the release for a default library's wheel, its file in
// the Pyodide host's libraries/, or webR's libraries.json, since the libraries' code and bricks come
// from the sources' archives, while without them it asks for those it runs. The folder cases need
// Chromium's folder picker, which the tests give a folder of the origin's private file system.
// The fixtures check that no request leaves the origin.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { openLink } from '@microquant/contracts/bundles';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { computed, expect, GIT_HOSTS, openSample, releaseFolder, test, waitForCached, withDefaultSources, type FakeAnswer } from './fixtures.ts';
import type { ReleaseServer } from '../browser/serve.ts';
import { chooseSourcePlace, chooseStorage, continueFirstSync, goToOpenLink, inIndexedDb, openSettings, openSourceRow, PRICES, sharedRepo } from './helpers.ts';

/** A Python sample whose bricks need no network. */
const TITLE = 'Prices and indicators';
/** One of its bricks, by its stored id, and as its files name it. */
const STORED_BRICK = '_root.lib/examples/feeds.mock.pseudorandom_hloc';
const FILE_BRICK = 'examples/feeds.mock.pseudorandom_hloc';
/** An R sample, whose bricks are rexamples'. */
const R_SAMPLE = 'forecast-with-arima';

/** The release's files that the default sources' archives stand in for, as the release's paths: the default libraries' wheels and their files in the Pyodide host's libraries/, and webR's libraries.json. */
const LIBRARY_FILES = {
  wheel: /^\/pyodide\/[0-9a-f]{16}\/microquant_(brickutils|examples)-[^/]+\.whl$/,
  libraryFile: /^\/pyodide\/[0-9a-f]{16}\/libraries\/(brickutils|examples|rexamples)\.json$/,
  rLibraries: /^\/webr\/[0-9a-f]{16}\/libraries\.json$/,
};

/** The paths the release was asked for since the test began, which the server records for every page, worker and the Service Worker alike. */
const asked = (server: ReleaseServer): string[] => server.sent().map(({ path }) => new URL(path, 'http://release').pathname);

/**
 * Checks the default libraries' files the release was asked for: with the default sources, none;
 * without them, the wheel of the Python libraries a run used, where `python`, and webR's
 * libraries.json, where `r`, which shows the check reads the requests.
 */
function checkLibraryFiles(server: ReleaseServer, { python = true, r = false }: { python?: boolean; r?: boolean } = {}): void {
  const paths = asked(server);
  const of = (pattern: RegExp) => paths.filter((path) => pattern.test(path));
  if (withDefaultSources()) {
    expect(of(LIBRARY_FILES.wheel), "the default libraries' wheels the release was asked for").toEqual([]);
    expect(of(LIBRARY_FILES.libraryFile), "the default libraries' files in the assets' libraries/ the release was asked for").toEqual([]);
    expect(of(LIBRARY_FILES.rLibraries), "webR's libraries.json, if the release was asked for it").toEqual([]);
  } else {
    if (python) {
      expect(of(LIBRARY_FILES.wheel).some((path) => path.includes('/microquant_examples-')), "the examples library's wheel, without default sources").toBe(true);
    }
    if (r) {
      expect(of(LIBRARY_FILES.rLibraries).length, "webR's libraries.json, without default sources").toBeGreaterThan(0);
    }
  }
}

/** Shows Settings' Sources, from the sidebar's gear. */
async function showSources(page: Page): Promise<Locator> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  const section = page.getByTestId('settings-section');
  await expect(section.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible();
  return section;
}

/** Waits for the dagboard's compute to end with no brick failing. */
async function computedWithoutFailing(page: Page, timeout?: number): Promise<void> {
  await computed(page, timeout);
  await expect(page.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await expect(page.getByText("Couldn't compute the dagboard")).toHaveCount(0);
}

/** The files of the release's bundle of the sample `file`, a format 1 bundle, by path. */
function sampleBundle(file: string): Record<string, Uint8Array> {
  return unzipSync(readFileSync(join(releaseFolder(), 'samples', `${file}.zip`)));
}

/** Gives the context's windows a folder picker, which picks the folder `name` of the origin's private file system. */
async function pickerOf(context: BrowserContext, name: string): Promise<void> {
  await context.addInitScript((folder) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }),
    });
  }, name);
}

/** Writes `files`, by path, into the folder `name` of the page's origin's private file system, making the folders on the way. */
function writeToFolder(page: Page, name: string, files: Record<string, Uint8Array>): Promise<void> {
  return page.evaluate(
    async ([top, written]) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(top, { create: true });
      for (const [path, bytes] of written) {
        const parts = path.split('/');
        let folder = root;
        for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
        const writable = await (await folder.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
        await writable.write(new Uint8Array(bytes));
        await writable.close();
      }
    },
    [name, Object.entries(files).map(([path, bytes]) => [path, Array.from(bytes)] as const)] as const,
  );
}

/** A repo's commit on a fake GitHub, which reads it as GitHub's REST API and raw files answer any origin. */
const COMMIT = 'e2e6'.repeat(10);
const TREE = 'e2e7'.repeat(10);
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** Answers the reads of ada/dagboards at COMMIT, with `files`, as GitHub does, for a link to it to open. */
function readOnlyGitHub(files: ReadonlyMap<string, Uint8Array>): (url: URL, request: { method?: string }) => FakeAnswer {
  const api = `${GIT_HOSTS[0]}/repos/ada/dagboards`;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' };
  const json = (value: unknown, status = 200): FakeAnswer => ({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(value) });
  return ({ href: url, origin, pathname }, request) => {
    if (request.method === 'OPTIONS') return { status: 204, headers: cors, body: '' };
    if (origin === GIT_HOSTS[1]) {
      const bytes = pathname.startsWith(`/ada/dagboards/${COMMIT}/`) ? files.get(decodeURIComponent(pathname.slice(`/ada/dagboards/${COMMIT}/`.length))) : undefined;
      return bytes ? { headers: cors, body: Buffer.from(bytes) } : { status: 404, headers: cors, body: '404: Not Found' };
    }
    if (url === api) return json({ default_branch: 'main' });
    if (url === `${api}/commits/main` || url === `${api}/commits/${COMMIT}`) return { headers: cors, body: COMMIT };
    if (url === `${api}/tags?per_page=100`) return json([]);
    if (url === `${api}/git/ref/heads/main`) return json({ object: { sha: COMMIT } });
    if (url === `${api}/git/commits/${COMMIT}`) return json({ sha: COMMIT, tree: { sha: TREE } });
    if (url === `${api}/git/trees/${COMMIT}?recursive=1` || url === `${api}/git/trees/${TREE}?recursive=1`) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', sha: blobSha(bytes), size: bytes.length })) });
    }
    return json({ message: 'Not Found' }, 404);
  };
}

const onlyWithDefaultSources = () => test.skip(!withDefaultSources(), 'the release was built without APP_DEFAULT_SOURCES=on');

test("a new workspace has the default sources, and a Python sample opens from the samples' source, computes, and opens again offline", async ({ page, server }) => {
  onlyWithDefaultSources();
  server.sent(true);
  await page.goto('/');
  const sources = await showSources(page);
  const row = (namespace: string) => sources.locator(`[data-testid="workspace-source"][data-source="${namespace}"]`);
  await expect(row('brickutils').getByTestId('source-line')).toHaveText(/^brickutils · Default · library\/v\d+\.\d+\.\d+$/);
  await expect(row('examples').getByTestId('source-line')).toHaveText(/^Samples · Default · library\/v\d+\.\d+\.\d+$/);
  await expect(row('examples').getByTestId('source-attention')).toHaveCount(0);
  await expect(sources.getByTestId('built-in-source')).toHaveCount(0);

  await openSourceRow(row('examples'));
  await expect(row('examples').getByTestId('source-default')).toBeVisible();
  await expect(row('examples').getByTestId('source-remove')).toHaveCount(0);
  await row('examples').getByTestId('source-dagboards-toggle').click();
  await row('examples').locator(`[data-dagboard="${TITLE}"]`).getByTestId('source-dagboard-open').click();

  await expect(page).toHaveURL(new RegExp(`/examples/dagboards/${encodeURIComponent(TITLE)}(\\?|$)`));
  await expect(page.getByTestId('read-only-source-banner')).toContainText("the app's default sources are never written to");
  await computedWithoutFailing(page);

  // Installed, with every file the Service Worker keeps, which leaves out the libraries' wheels
  await waitForCached(page);
  checkLibraryFiles(server);
  // The server refuses every request from here
  server.offline = true;
  await page.reload();
  await expect(page.getByTestId('read-only-source-banner')).toBeVisible();
  await computedWithoutFailing(page);
});

test("a default source's library's brick opens at its library's page, read-only, and its built-in page redirects there", async ({ page }) => {
  onlyWithDefaultSources();
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  await expect(page).toHaveURL(/\/brickutils\/bricks\/txt\.uppercase$/);
  await expect(page.getByTestId('read-only-source-banner')).toContainText("the app's default sources are never written to");
  // The sidebar's recent bricks list it by the id the app gives it
  await page.goto('/');
  const bricks = page.getByTestId('sidebar').getByRole('region', { name: 'Bricks', exact: true });
  await expect(bricks.getByRole('link', { name: 'txt.uppercase' })).toHaveAttribute('href', '/brickutils/bricks/txt.uppercase');
});

test.describe("dagboards that name the default libraries' bricks", () => {
  test.beforeEach(({ server }) => {
    server.sent(true);
  });

  test("a sample's format 1 bundle, with stored ids, is kept with them in the browser, and its dagboard computes there, again after a reload", async ({ page, server }) => {
    // The release's bundle is format 1's, and names the brick by its stored id
    const bundle = sampleBundle(PRICES);
    expect(Object.keys(bundle)).toContain('manifest.json');
    const dagboards = Object.entries(bundle).filter(([path]) => path.startsWith('dagboards/')).map(([, bytes]) => new TextDecoder().decode(bytes));
    expect(dagboards.some((text) => text.includes(`"${STORED_BRICK}"`))).toBe(true);

    await openSample(page, PRICES);
    await computedWithoutFailing(page);
    // The browser keeps the stored ids, as an earlier release kept them
    expect((await inIndexedDb(page, STORED_BRICK)).holding.length).toBeGreaterThan(0);
    await page.goto(`/dagboards/${encodeURIComponent(TITLE)}`);
    await computedWithoutFailing(page);
    await page.reload();
    await computedWithoutFailing(page);
    expect((await inIndexedDb(page, STORED_BRICK)).holding.length).toBeGreaterThan(0);
    checkLibraryFiles(server);
  });

  test("an R sample, whose bricks are rexamples', computes from its format 1 bundle", async ({ page, server, browserName }) => {
    test.skip(browserName !== 'chromium', "the release's webR runs in Chromium first");
    test.setTimeout(300_000);
    await openSample(page, R_SAMPLE);
    await computedWithoutFailing(page, 240_000);
    checkLibraryFiles(server, { python: false, r: true });
  });

  test("an earlier release's backup, in format 1's layout with stored ids, upgrades in the folder the workspace is kept in, and its dagboard computes", async ({ context, page, server, browserName }) => {
    test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
    const FOLDER = 'earlier';
    await pickerOf(context, FOLDER);
    // A format 1 bundle, as an earlier release's backup unzipped in the folder, with the brick's stored id
    const bundle = sampleBundle(PRICES);
    await page.goto('/dagboards');
    await writeToFolder(page, FOLDER, bundle);

    await openSettings(page, 'sidebar');
    await chooseStorage(page, 'Folder on this device');
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await expect(page.getByTestId('storage-location')).toHaveText(FOLDER);
    // Its layout is format 1's, which syncs once it's upgraded
    await page.getByTestId('settings-section').getByRole('button', { name: 'Upgrade folder', exact: true }).click();
    await continueFirstSync(page);
    await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
    await page.keyboard.press('Escape');

    await page.goto(`/dagboards/${encodeURIComponent(TITLE)}`);
    await computedWithoutFailing(page);
    checkLibraryFiles(server);
  });

  test("a folder's .dgb, which names the brick as files do, opens from the folder added as a source, and computes", async ({ page, server, newContext, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
    const FOLDER = 'Rates';
    // The workspace with the sample, as a folder keeps it: its .dgb names the brick as files do
    const files = await sharedRepo(page, testInfo);
    const dgb = new TextDecoder().decode(files.get(`dagboards/${TITLE}.dgb`));
    expect(dgb).toContain(`"${FILE_BRICK}"`);
    expect(dgb).not.toContain('_root.lib');

    const context = await newContext();
    await pickerOf(context, FOLDER);
    const other = await context.newPage();
    await other.goto('/dagboards');
    await writeToFolder(other, FOLDER, Object.fromEntries(files));
    await showSources(other);
    await other.getByTestId('settings-section').getByTestId('add-workspace-source').click();
    const dialog = other.getByRole('dialog', { name: 'Add a source' });
    await chooseSourcePlace(other, 'Folder on this device');
    await dialog.getByTestId('source-choose-folder').click();
    await expect(dialog.getByTestId('source-folder')).toHaveText(FOLDER);
    await dialog.getByTestId('source-name').fill('rates');
    await dialog.getByTestId('source-add').click();
    await expect(other.getByTestId('settings-section').locator('[data-testid="workspace-source"][data-source="rates"]')).toBeVisible();
    await other.keyboard.press('Escape');

    await other.goto(`/rates/dagboards/${encodeURIComponent(TITLE)}`);
    await computedWithoutFailing(other);
    checkLibraryFiles(server);
  });

  test("a repo's .dgb, which names the brick as files do, opens from the repo's link and computes in its sandbox", async ({ page, server, newContext, fakeHosts }, testInfo) => {
    const files = await sharedRepo(page, testInfo);
    expect(new TextDecoder().decode(files.get(`dagboards/${TITLE}.dgb`))).toContain(`"${FILE_BRICK}"`);
    const context = await newContext(await fakeHosts(GIT_HOSTS, readOnlyGitHub(files)));
    const other = await context.newPage();
    await goToOpenLink(other, openLink({ source: { kind: 'git', repo: { host: 'github.com', path: 'ada/dagboards' } }, dagboard: TITLE }));
    await expect(other).toHaveURL(new RegExp(`/preview/${encodeURIComponent(TITLE)}`));
    await expect(other.getByTestId('sandbox-banner')).toContainText(`from the repo github.com/ada/dagboards at main, commit ${COMMIT.slice(0, 7)}`);
    await computedWithoutFailing(other);
    checkLibraryFiles(server);
  });
});
