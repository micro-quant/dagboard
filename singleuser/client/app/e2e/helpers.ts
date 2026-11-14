// Helpers that several of the app's e2e files share: the Prices sample, the dagboard's views, the
// Settings dialog, a repo of the workspace, the workspace kept in a repo, the AI key and Settings →
// AI, and webR's files and samples.
import type { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import type { Sample } from '@microquant/samples';
import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { devices, type BrowserContextOptions, type Download, type Locator, type Page, type TestInfo } from '@playwright/test';
import { unzipSync } from 'fflate';
import { expect, openSample, type FakeAnswer } from './fixtures.ts';

export const PRICES = 'prices-and-indicators';

/** A context's options as Playwright's preset for the device `name`, but for Firefox's lacking `isMobile`, which the app doesn't read. */
export function device(name: string, browserName: string): BrowserContextOptions {
  const { isMobile, ...options } = devices[name]!;
  return browserName === 'firefox' ? options : { ...options, isMobile };
}

/** Whether a request is for a webR file: its assets, or its host's worker script. */
export const isWebR = (url: string): boolean => /\/webr\/|\/assets\/webr\.worker-/.test(new URL(url).pathname);

/** Whether a sample has R bricks, as its tags say, which run in Chromium first, as the release's webR does. */
export const runsR = (sample: Sample): boolean => sample.tags.some((tag) => tag === 'R' || tag === 'Python and R');

/**
 * Shows `view` on the dagboard's page: its toolbar's Graph, a toggle, opens the graph as it
 * was closed, split or expanded, or goes back to the dagboard, and the graph's control
 * expands the split's graph and back.
 */
export async function showView(page: Page, view: 'Dagboard' | 'Graph' | 'Split'): Promise<void> {
  const graph = page.getByRole('button', { name: 'Graph', exact: true });
  const split = page.locator('[data-tour="dagboard-split"]');
  const to = view.toLowerCase();
  if ((view === 'Dagboard') === ((await graph.getAttribute('aria-pressed')) === 'true')) {
    await graph.click();
  }
  if (view !== 'Dagboard') {
    await expect(split).not.toHaveAttribute('data-view', 'dagboard');
    if ((await split.getAttribute('data-view')) !== to) {
      await page.locator('[data-tour="dagboard-graph-expand"]').click();
    }
  }
  await expect(split).toHaveAttribute('data-view', to);
}

/**
 * Goes to a link that opens a dagboard where it lives, as openLink writes it, on the app's origin:
 * the link is dagboard.ai's, where the app is, and its path and query are the app's here.
 */
export async function goToOpenLink(page: Page, link: string): Promise<void> {
  const url = new URL(link);
  expect(url.origin).toBe('https://dagboard.ai');
  expect(url.pathname).toBe('/open');
  await page.goto(`${url.pathname}${url.search}`);
}

/**
 * The dialog, once its opening transition has ended: WebKit loses a click on a button that the
 * transition moves between the press and the release.
 */
export async function opened(dialog: Locator): Promise<Locator> {
  await expect.poll(() => dialog.evaluate((element) => {
    const modal = element.closest('[role="dialog"]') ?? element;
    return getComputedStyle(modal).opacity === '1' && modal.getAnimations().length === 0;
  })).toBe(true);
  return dialog;
}

/**
 * Opens the Settings dialog at Storage: from the rail's gear, as a dagboard's page shows the sidebar,
 * or from the sidebar's.
 */
export async function openSettings(page: Page, from: 'rail' | 'sidebar' = 'rail'): Promise<void> {
  await page.getByTestId(from === 'rail' ? 'sidebar-rail' : 'sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Storage/ }).click();
  await expect(page.getByText('Workspace storage', { exact: true })).toBeVisible();
}

/**
 * Downloads the workspace with Download workspace, in Settings' Storage, opened from the sidebar's
 * gear, and closes Settings: the download.
 */
export async function downloadWorkspace(page: Page): Promise<Download> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Storage/ }).click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('download-workspace').click();
  const download = await downloading;
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  return download;
}

/** Picks where the workspace is kept in Storage's Workspace storage, which then asks what that place needs. */
export async function chooseStorage(page: Page, place: string): Promise<void> {
  await page.getByTestId('storage-choice').click();
  await page.getByRole('option', { name: place, exact: true }).click();
}

/**
 * Opens a source's row in Settings' Sources, whose one line a click opens to show the rest: where
 * the source is, what it says of its code, and its actions.
 */
export async function openSourceRow(row: Locator): Promise<void> {
  const toggle = row.getByTestId('source-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** Picks where a source is in Add a source's dropdown, which then asks what that place needs. */
export async function chooseSourcePlace(page: Page, place: string): Promise<void> {
  await page.getByRole('dialog', { name: 'Add a source' }).getByTestId('source-place').click();
  await page.getByRole('option', { name: place, exact: true }).click();
}

const REPO_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'accept, authorization, content-type',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE',
};

/**
 * Answers a request to api.github.com from `github`, a fake GitHub of the monoserver's tests
 * (@microquant/monoserver/repo-fakes) that keeps the workspace in its repos, with CORS, as
 * GitHub answers any origin.
 */
export async function repoAnswer(github: FakeGitHub, url: URL, request: IncomingMessage, sent: Buffer): Promise<FakeAnswer> {
  if (request.method === 'OPTIONS') {
    return { status: 204, headers: REPO_CORS, body: '' };
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers[name] = value;
  }
  const answer = await github.fetch(url.href, {
    method: request.method ?? 'GET', headers, ...(sent.length > 0 && { body: sent.toString() }),
  });
  return { status: answer.status, headers: { ...REPO_CORS, ...Object.fromEntries(answer.headers) }, body: Buffer.from(await answer.arrayBuffer()) };
}

/**
 * Continues the first sync with the place the workspace was just kept in, which stops to show what
 * it adds to the place and to this browser where it adds anything, and waits until it's done.
 */
export async function continueFirstSync(page: Page): Promise<void> {
  const review = page.getByTestId('storage-sync-review');
  const synced = page.getByTestId('storage-folder').getByText(/^Last synced/);
  await expect(review.or(synced).first()).toBeVisible({ timeout: 30_000 });
  if (await review.isVisible()) {
    await expect(review).toContainText('The first sync with');
    await review.getByRole('button', { name: 'Continue' }).click();
    await expect(review).toHaveCount(0);
  }
}

/** Chooses `path`, a repo on GitHub, from Storage's Workspace storage, with the user's token for GitHub, whose first sync then waits for its review. */
export async function chooseRepo(page: Page, path: string, token: string): Promise<void> {
  await chooseStorage(page, 'GitHub');
  const chooser = page.getByTestId('repo-chooser');
  await chooser.getByTestId('repo-path').fill(path);
  await chooser.getByTestId('host-token').fill(token);
  await chooser.getByRole('button', { name: 'Use this repo' }).click();
  await expect(page.getByTestId('storage-choice')).toHaveValue('GitHub');
  await expect(page.getByTestId('storage-location')).toHaveText(`${path}, branch main`);
}

/** Keeps the workspace in `path`, a repo on GitHub, as chooseRepo does, and continues its first sync. */
export async function keepInRepo(page: Page, path: string, token: string): Promise<void> {
  await chooseRepo(page, path, token);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
}

/**
 * Opens Share via git from the open dagboard's Share dialog, since Settings' Storage has
 * none, by its git repo card.
 */
export async function openShareViaGit(page: Page): Promise<Locator> {
  await page.locator('[data-tour="dagboard-toolbar-share"]').click();
  await page.locator('[data-way="git"]').click();
  await page.getByRole('button', { name: 'Share via git…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share via git' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Settings → AI's first part, with the sources and the model. */
export const aiSourcePart = (page: Page): Locator => page.getByRole('dialog', { name: 'Settings' }).locator('#settings-part-dagboard-to-ai');

/**
 * Sets up the key from the assistant's panel, beside a new dagboard: its Set up AI card opens
 * Settings → AI at its first part, whose Save keeps the key, with Remember as `remember` says, and
 * Settings closes.
 */
export async function setUpKeyFromPanel(page: Page, { remember = true }: { remember?: boolean } = {}): Promise<void> {
  await page.goto('/dagboards/_new');
  await page.locator('[data-tour="dagboard-toolbar"]').getByRole('button', { name: 'Open AI assistant' }).click();
  // The panel's card: the sidebar's rail shows a Set up AI button too, once it has read that no AI is set up
  await page.getByRole('complementary').getByRole('button', { name: 'Set up AI', exact: true }).click();
  const part = aiSourcePart(page);
  await part.locator('input[type="password"]').fill(KEY);
  const rememberBox = part.getByRole('checkbox', { name: 'Remember on this device' });
  // Remember is on by default
  await expect(rememberBox).toBeChecked();
  if (!remember) {
    // The box itself, again until it's off: in WebKit, a click on the label's text or on the box
    // left it checked in some runs, which Playwright's uncheck says. The keys kept show it stayed off
    await expect(async () => {
      await rememberBox.uncheck({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await expect(rememberBox).not.toBeChecked();
  }
  await part.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part.getByRole('status')).toHaveText('Saved.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
}

export const encoded = (text: string) => new TextEncoder().encode(text);
// The lock of a repo of dagboards, which says whether it's a backup
export const REPO_LOCK = '.dagboard/lock.json';

/**
 * The files of the workspace with the Prices sample as a repo of it holds them, by path in the repo:
 * its backup's, in the same layout, with a lock that doesn't say it's a backup. The app shares a
 * repo from the folder it keeps the workspace in, which only Chromium's windows can pick.
 */
export async function sharedRepo(page: Page, testInfo: TestInfo): Promise<Map<string, Uint8Array>> {
  await openSample(page, PRICES);
  await page.goto('/dagboards');
  const download = await downloadWorkspace(page);
  const zipped = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(zipped);
  const files = new Map(Object.entries(unzipSync(readFileSync(zipped))));
  const { backup, ...lock } = JSON.parse(new TextDecoder().decode(files.get(REPO_LOCK)));
  expect(backup).toBe(true);
  files.set(REPO_LOCK, encoded(`${JSON.stringify(lock, null, 2)}\n`));
  return files;
}

/** The repo a test keeps a workspace in, on a fake GitHub, to bring a workspace's backup back. */
export const WORKSPACE_REPO = 'ada/workspace';

/**
 * Brings a workspace's backup into the page's empty workspace, as a workspace comes back from the
 * repo it's kept in: `github`, which the page's context reaches as GitHub and which takes `token`,
 * gets WORKSPACE_REPO with the backup's files, with a lock that doesn't say it's a backup, and
 * Storage keeps the page's workspace there.
 */
export async function restoreFromRepo(page: Page, github: FakeGitHub, files: Record<string, Uint8Array>, token: string): Promise<void> {
  const lock = JSON.parse(new TextDecoder().decode(files[REPO_LOCK])) as Record<string, unknown>;
  delete lock.backup;
  github.repo(WORKSPACE_REPO, { ...files, [REPO_LOCK]: encoded(`${JSON.stringify(lock, null, 2)}\n`) });
  await page.goto('/dagboards');
  await openSettings(page, 'sidebar');
  await keepInRepo(page, WORKSPACE_REPO, token);
  await page.keyboard.press('Escape');
}

export const PANEL = 'Made-up daily prices';

export const KEY = 'sk-ant-api03-e2e-test-key-0123456789';

/** The IndexedDB databases of the page's origin, and those that hold `text`: in a key or a value, its bytes included. */
export function inIndexedDb(page: Page, text: string): Promise<{ databases: string[]; holding: string[] }> {
  return page.evaluate(async (wanted) => {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const has = (value: unknown, seen = new Set<unknown>()): boolean => {
      if (typeof value === 'string') return value.includes(wanted);
      if (value === null || typeof value !== 'object' || seen.has(value)) return false;
      seen.add(value);
      if (value instanceof ArrayBuffer) return decoder.decode(value).includes(wanted);
      if (ArrayBuffer.isView(value)) return decoder.decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).includes(wanted);
      if (value instanceof Blob) return false;
      const entries = value instanceof Map ? [...value.entries()].flat() : Object.values(value);
      return entries.some((entry) => has(entry, seen));
    };
    const request = <T>(req: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const databases = (await indexedDB.databases()).map(({ name }) => name).filter((name): name is string => !!name);
    const holding: string[] = [];
    for (const name of databases) {
      const db = await request(indexedDB.open(name));
      try {
        for (const store of [...db.objectStoreNames]) {
          const objects = db.transaction(store).objectStore(store);
          const [keys, values] = await Promise.all([request(objects.getAllKeys()), request(objects.getAll())]);
          if (has(keys) || has(values)) holding.push(`${name}/${store}`);
        }
      } finally {
        db.close();
      }
    }
    return { databases, holding };
  }, text);
}
