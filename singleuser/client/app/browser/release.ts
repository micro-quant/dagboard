// Checks the release build in Chromium, outside npm test and CI:
//   npm run browser:release --workspace @microquant/app [-- --quality 11] [--out results.json]
// It needs the Pyodide host's assets (npm run build:assets --workspace @microquant/pyodide-host),
// and Playwright's Chromium. It builds two releases with build/release.ts into temporary folders,
// with browser/check.html as a page too (browser/pyodide.ts): the first with Brotli at <quality>,
// and a second of another build. It serves the first as the README says (serveRelease), and:
// - a first visit opens the app: what it downloads until the Service Worker has the install files,
//   against the install set's budget, and the rest, which follows in the background, but for the
//   files left to a brick's first import. With
//   Python's first visit, from the release's files, against 14.4 MiB, these are the
//   two budgets that test/pyodide/release.test.ts checks at quality 5;
// - check.html runs a brick, five times in new tabs, through the Service Worker with nothing
//   from the network but revalidations: Python's first run in the profile, and then repeat visits
//   after one that ran Python, within 4 s at the median;
// - a brick that imports scikit-learn downloads the files left to its first import;
// - offline, a reload of check.html still runs a brick, and the one that imports scikit-learn;
// - with two tabs of the app open, the second release is published and checked for: both tabs show
//   the notice, the first reloads onto it with its Reload button, the second keeps the first
//   release, whose cache goes at the check after it closes.
// It gives navigator.storage.estimate() along the way, and prints the results as JSON.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Release, ReleaseStatus } from '@microquant/release';
import { chromium, type Browser, type Page } from 'playwright';
import { APP, appPage, BUDGETS, budgetSizes, buildRelease, sizes } from '../build/release.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import type { Answer } from './check.ts';
import { serveRelease, type ReleaseServer } from './serve.ts';

const { values: args } = parseArgs({ options: { quality: { type: 'string', default: '11' }, out: { type: 'string' } } });

/** The budget for a repeat visit's Python to be ready. */
const REPEAT_VISIT_BUDGET_MS = 4_000;
const NOTICE = 'A new release of dagboard.ai is ready';

const mib = (bytes: number) => Math.round((bytes / 2 ** 20) * 100) / 100;
const total = (sent: { bytes: number }[]) => sent.reduce((n, request) => n + request.bytes, 0);
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2;
};

// What the Service Worker says, as releaseStatus() asks it, once it controls the page
async function status(page: Page, check = false): Promise<ReleaseStatus> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 120_000 });
  return page.evaluate((type) => new Promise<ReleaseStatus>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event: MessageEvent<ReleaseStatus>) => resolve(event.data);
    navigator.serviceWorker.controller!.postMessage({ type }, [channel.port2]);
  }), check ? 'mq-release:check' : 'mq-release:status');
}

const releaseCaches = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((name) => /^mq-release:.*:[0-9a-f]{64}$/.test(name)).map((name) => name.slice(-64)).sort());
const estimate = (page: Page) => page.evaluate(async () => {
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  return { usageMiB: Math.round((usage / 2 ** 20) * 10) / 10, quotaMiB: Math.round(quota / 2 ** 20) };
});

// How many of a release's files its cache holds, of those it caches in the background
const cached = (page: Page, release: Release) => page.evaluate(async ({ id, paths }) => {
  const name = (await caches.keys()).find((key) => key.endsWith(`:${id}`));
  if (name === undefined) {
    return 0;
  }
  const keys = new Set((await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname));
  return paths.filter((path) => keys.has(`/${path}`)).length;
}, { id: release.id, paths: release.files.filter((file) => !file.lazy).map((file) => file.path) });

async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs: number): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > until) {
      return value;
    }
    await new Promise((wait) => setTimeout(wait, 500));
  }
}

const call = (page: Page, method: string, body: unknown): Promise<Answer> => page.evaluate(([m, b]) => window.monoserver.call(m, b), [method, body] as const);

// Saves a temporary brick and computes it, giving its one output, or what went wrong
async function runBrick(page: Page, name: string, code: string): Promise<unknown> {
  const pyodide = { org: '_root', bucket: 'lib', name: 'pyodide' };
  const saved = await call(page, 'mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: `_private/${name}`, code, runtimeEnvId: pyodide } });
  if (!saved.ok) {
    return saved;
  }
  const answer = await call(page, 'mq.faasd.FunctionService/Compute', { functionId: `_private/${name}`, inputs: { items: [] } });
  if (!answer.ok) {
    return answer;
  }
  const response = answer.response as { outputs?: { items?: { value?: { scalar?: Record<string, unknown> } }[] }; error?: { message: string } };
  return response.error?.message ?? Object.values(response.outputs?.items?.[0]?.value?.scalar ?? {})[0];
}

async function openCheck(page: Page, server: ReleaseServer) {
  await page.goto(`${server.url}browser/check.html`);
  await page.waitForFunction(() => window.monoserver !== undefined);
}

async function visits(browser: Browser, server: ReleaseServer, first: Release, second: Release, secondDir: string) {
  const context = await browser.newContext();
  const later = new Set(first.files.filter((file) => !file.install && !file.lazy).map((file) => `/${file.path}`));
  const lazy = new Set(first.files.filter((file) => file.lazy).map((file) => `/${file.path}`));

  // A first visit, until the Service Worker has the install files, and then the rest
  server.sent(true);
  const started = performance.now();
  const tab1 = await context.newPage();
  await tab1.goto(`${server.url}~`);
  const installed = await status(tab1, true);
  const installMs = Math.round(performance.now() - started);
  const sentToInstall = server.sent(false).filter((request) => !later.has(request.path));
  const afterInstall = await estimate(tab1);
  const background = first.files.filter((file) => !file.lazy).length;
  const files = await eventually(() => cached(tab1, first), (count) => count === background, 600_000);
  const sent = server.sent(true);
  const firstVisit = {
    installMs,
    ready: installed.ready?.id === first.id,
    downloadMiB: mib(total(sentToInstall)),
    requests: sentToInstall.length,
    laterMiB: mib(total(sent.filter((request) => later.has(request.path)))),
    lazyMiB: mib(total(sent.filter((request) => lazy.has(request.path)))),
    allCached: files === background,
    estimate: { afterInstall, afterAll: await estimate(tab1) },
  };

  // Visits that run Python, through the Service Worker
  const repeatVisits = [];
  let check: Page | undefined;
  for (let i = 0; i < 5; i++) {
    await check?.close();
    check = await context.newPage();
    await openCheck(check, server);
    const readyMs = await check.evaluate(() => window.monoserver.ready());
    const repeat = server.sent(true);
    repeatVisits.push({
      readyMs,
      running: (await status(check)).running?.id === first.id,
      fromNetwork: repeat.map((request) => `${request.path} ${request.bytes}`),
    });
  }
  check = check!;

  // A library left to a brick's first import, which downloads it then
  const sklearn = 'import sklearn\n\n\ndef handle() -> str:\n    return sklearn.__version__\n';
  server.sent(true);
  const firstImport = { brick: await runBrick(check, 'first-import', sklearn), MiB: mib(total(server.sent(true).filter((request) => lazy.has(request.path)))) };

  // Offline
  server.offline = true;
  await check.reload();
  await check.waitForFunction(() => window.monoserver !== undefined);
  const offline = {
    crossOriginIsolated: await check.evaluate(() => crossOriginIsolated),
    brick: await runBrick(check, 'offline', 'def handle() -> str:\n    return "ran offline"\n'),
    firstImport,
    importedBefore: await runBrick(check, 'offline-import', sklearn),
  };
  server.offline = false;
  await check.close();

  // Two tabs across a second release
  const tab2 = await context.newPage();
  await tab2.goto(`${server.url}~`);
  await status(tab2);
  server.root = secondDir;
  server.sent(true);
  const checked = await status(tab1, true);
  const downloaded = server.sent(true);
  const noticed = await Promise.all([tab1, tab2].map((tab) => tab.getByText(NOTICE).waitFor({ timeout: 30_000 }).then(() => true, () => false)));
  await Promise.all([tab1.waitForEvent('load'), tab1.getByRole('button', { name: 'Reload', exact: true }).click()]);
  const running = { tab1: (await status(tab1)).running?.id, tab2: (await status(tab2)).running?.id };
  const before = await releaseCaches(tab1);
  await tab2.close();
  await status(tab1, true);
  const twoTabs = {
    ready: checked.ready?.id === second.id,
    downloadMiB: mib(total(downloaded)),
    downloaded: downloaded.filter((request) => request.bytes > 0).map((request) => request.path),
    noticed,
    reloaded: running.tab1 === second.id,
    kept: running.tab2 === first.id,
    cachesBefore: before.map((id) => (id === first.id ? 'first' : id === second.id ? 'second' : id)),
    cachesAfter: (await releaseCaches(tab1)).map((id) => (id === first.id ? 'first' : id === second.id ? 'second' : id)),
    estimate: await estimate(tab1),
  };
  await context.close();
  return { firstVisit, repeatVisits, offline, twoTabs };
}

const quality = Number(args.quality);
const dirs = { first: mkdtempSync(join(tmpdir(), 'app-release-first-')), second: mkdtempSync(join(tmpdir(), 'app-release-second-')) };
// check.html as a page of each release
const pages = { build: { rolldownOptions: { input: { index: join(APP, 'index.html'), check: join(APP, 'browser', 'check.html') } } } };
let server: ReleaseServer | undefined;
let browser: Browser | undefined;
try {
  console.error(`Building the first release into ${dirs.first}, with Brotli at quality ${quality}`);
  const first = await buildRelease({ assets: PYODIDE_ASSETS, out: dirs.first, build: '0.1.0+111111111111', quality, vite: pages });
  console.error(`Building the second release into ${dirs.second}`);
  const second = await buildRelease({ assets: PYODIDE_ASSETS, out: dirs.second, build: '0.1.0+222222222222', quality: 1, vite: pages });
  server = await serveRelease(dirs.first);
  browser = await chromium.launch({ headless: true });
  console.error(`Running the checks in chromium ${browser.version()}`);
  const results = await visits(browser, server, first.release, second.release, dirs.second);
  const { firstVisit, repeatVisits, offline, twoTabs } = results;
  const budgets = budgetSizes(first, readFileSync(join(dirs.first, appPage(dirs.first)), 'utf8'));
  const result = {
    browser: `chromium ${browser.version()}`,
    sizes: Object.fromEntries(Object.entries(sizes(first)).map(([part, value]) => [part, { ...value, bytes: mib(value.bytes), sent: mib(value.sent) }])),
    // Python's first visit from the files, and the install set as the first visit downloaded it
    budgets: {
      pythonFirstVisit: { MiB: mib(budgets.pythonFirstVisit.sent), files: budgets.pythonFirstVisit.files.length, budgetMiB: mib(BUDGETS.pythonFirstVisit) },
      installSet: { MiB: mib(budgets.installSet.sent), downloadedMiB: firstVisit.downloadMiB, files: budgets.installSet.files.length, budgetMiB: mib(BUDGETS.installSet) },
    },
    ...results,
    passed: {
      firstVisit: firstVisit.ready && firstVisit.allCached,
      pythonFirstVisitWithinF6a: budgets.pythonFirstVisit.sent <= BUDGETS.pythonFirstVisit,
      installSetWithinBudget: firstVisit.downloadMiB <= mib(BUDGETS.installSet),
      throughTheServiceWorker: repeatVisits.every((visit) => visit.running && visit.fromNetwork.every((line) => line.endsWith(' 0'))),
      repeatVisits: median(repeatVisits.slice(1).map((visit) => visit.readyMs)) <= REPEAT_VISIT_BUDGET_MS,
      offline: offline.brick === 'ran offline' && offline.crossOriginIsolated,
      firstImportThenOffline: typeof offline.firstImport.brick === 'string' && offline.firstImport.MiB > 0 && offline.importedBefore === offline.firstImport.brick,
      twoTabs: twoTabs.ready && twoTabs.noticed.every(Boolean) && twoTabs.reloaded && twoTabs.kept && twoTabs.cachesBefore.length === 2 && twoTabs.cachesAfter.join() === 'second'
        && !twoTabs.downloaded.some((path) => path.startsWith('/pyodide/')),
    },
  };
  console.log(JSON.stringify(result, null, 1));
  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify(result, null, 1)}\n`);
  }
  // The sizes are reported, not failed on: test/pyodide/release.test.ts fails on them
  if (!Object.entries(result.passed).every(([name, passed]) => passed || name === 'pythonFirstVisitWithinF6a' || name === 'installSetWithinBudget')) {
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server?.close();
  Object.values(dirs).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
}
