// The smoke run of a deployed release, in Chromium, outside npm test and CI:
//   npm run smoke:remote --workspace @microquant/app -- --url <url> [--header-file <file>] [--out <file.json>] [--skip <checks>]
// <url> is where the release is served, such as a preview URL behind an authenticating proxy. The
// header file holds one `Name: value` line, such as `Authorization: Bearer <JWT>`, which
// every request to <url>'s origin carries, and no other: it's never printed. It checks:
// - the page: the app's home, /~, answers 200 with cross-origin isolation's headers and the page's CSP;
// - isolation: the page is cross-origin isolated, with SharedArrayBuffer, which the Pyodide hosts'
//   interrupt buffers need;
// - compute: from the gallery, the app's or the site's page in the release, it opens the
//   sample Prices and indicators, whose charts Python computes, changes its Symbol, and waits for
//   Python to recompute them, as the browser tests' new visitor does (e2e/new-visitor.e2e.ts);
// - the site's pages, which the host serves itself, beside the app: the gallery, /samples/, with its
//   cards, and the docs, /docs/, each answer 200 with the site's page rather than the app's, and
//   /samples redirects to /samples/. A host that loses them, whose 404 the app's links would
//   open, fails the run.
// --skip, or SMOKE_SKIP when it's not given, names checks to skip, comma-separated, such as
// `compute`: each is reported with ok true and skipped true, and a name that's no check's stops the
// run before it starts. The compute check is skipped too, rather than failed, when it fails after
// the run saw that the default libraries' repos can't be read without a token, as when they're
// private and the browser has no token: the app's message that one "isn't public, or isn't there",
// or GitHub's 404 for its pinned commit. Once it sees that, it waits at most NO_ACCESS_MS more for
// each step, rather than COMPUTE_MS. Any other failure of compute fails the run.
// Service Workers are blocked, so that the header reaches every request the app makes: Playwright
// routes a page's and its workers' requests, but not every Service Worker's. It prints the results
// as JSON, and exits with 1 when a check fails. A failed compute check names the step that timed
// out, and the results end with the first errors the page logged and the requests that failed:
// their paths, without the query, which never holds the header.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { HOME_SEGMENT } from '../src/home-path.ts';
import { defaultRepos, LibrariesUnreadable, parseSkip, skippedBySetting, type Check, type CheckName } from './smoke-checks.ts';

const USAGE = 'Usage: npm run smoke:remote --workspace @microquant/app -- --url <url> [--header-file <file>] [--out <file.json>] [--skip <checks>]';
/** The sample it computes, and the input it changes. */
const SAMPLE = 'Prices and indicators';
const SYMBOL = 'ABC';
/** Python's first compute in a new profile, over the network, takes a while. */
const COMPUTE_MS = 300_000;
/** How long a step of compute may still take once the default libraries' repos turned out unreadable. */
const NO_ACCESS_MS = 60_000;
/** The app's default sources, whose repos the browser reads the libraries' bricks from. */
const DEFAULT_SOURCES = new URL('../default-sources.json', import.meta.url);

/** The site's pages it opens, by their checks' names: the gallery must show its cards. */
const SITE_PAGES = [
  { name: 'gallery', path: '/samples/', cards: true },
  { name: 'docs', path: '/docs/', cards: false },
] as const;
/** A folder of the site's pages without its `/`, which the host redirects to its path with it. */
const SLASHLESS = { name: 'gallery redirect', from: '/samples', to: '/samples/' } as const;

/** The errors kept for the results, so that one broken asset can't fill the log. */
const MAX_ERRORS = 20;

/** The header in `file`: one `Name: value` line. */
function readHeader(file: string): { name: string; value: string } {
  const line = readFileSync(file, 'utf8').trim();
  const match = /^([A-Za-z0-9-]+):\s*(\S.*)$/.exec(line);
  if (match === null || line.includes('\n')) {
    throw new Error(`${file} must hold one "Name: value" line`);
  }
  return { name: match[1]!, value: match[2]! };
}

/** The run's results so far, the checks it skips, and what it saw of the default libraries' repos. */
interface Run {
  checks: Check[];
  skip: Set<CheckName>;
  libraries: LibrariesUnreadable;
}

const firstLine = (err: unknown) => (err instanceof Error ? err.message.split('\n')[0]! : String(err));

/** Runs the check `name`, unless it's skipped, and reports whether it passed or was skipped. */
async function check({ checks, skip }: Run, name: CheckName, run: () => Promise<string>): Promise<boolean> {
  if (skip.has(name)) {
    checks.push(skippedBySetting(name));
    return true;
  }
  try {
    const seen = await run();
    checks.push({ name, ok: true, seen });
    return true;
  } catch (err) {
    checks.push({ name, ok: false, seen: firstLine(err) });
    return false;
  }
}

async function page(browser: Browser, url: URL, errors: string[], libraries: LibrariesUnreadable, header?: { name: string; value: string }): Promise<Page> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  if (header !== undefined) {
    await context.route((target) => target.origin === url.origin, (route) =>
      route.continue({ headers: { ...route.request().headers(), [header.name.toLowerCase()]: header.value } }));
  }
  const keep = (line: string) => {
    if (errors.length < MAX_ERRORS) errors.push(line.split('\n')[0]!);
  };
  const path = (target: string) => {
    const parsed = new URL(target);
    return parsed.origin === url.origin ? parsed.pathname : `${parsed.origin}${parsed.pathname}`;
  };
  context.on('response', (response) => {
    libraries.response(response.status(), response.url());
    if (response.status() >= 400) keep(`HTTP ${response.status()} ${path(response.url())}`);
  });
  context.on('requestfailed', (request) => keep(`${request.failure()?.errorText ?? 'failed'} ${path(request.url())}`));
  const tab = await context.newPage();
  tab.on('pageerror', (err) => keep(`page error: ${err.message}`));
  tab.on('console', (message) => {
    libraries.console(message.text());
    if (message.type() === 'error') keep(`console: ${message.text()}`);
  });
  tab.on('worker', (worker) => worker.on('console', (message) => {
    libraries.console(message.text());
    if (message.type() === 'error') keep(`worker console: ${message.text()}`);
  }));
  return tab;
}

/**
 * Runs `wait`, and names `step` in its error, so that a timeout says what never showed. Once the
 * default libraries' repos turned out unreadable, it gives up after NO_ACCESS_MS.
 */
async function step<T>(name: string, wait: () => Promise<T>, libraries: LibrariesUnreadable): Promise<T> {
  try {
    return await libraries.race(wait(), NO_ACCESS_MS);
  } catch (err) {
    throw new Error(`${name}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

/** The isolation and compute checks, on the page that opened. */
async function isolationAndCompute(tab: Page, run: Run) {
  await check(run, 'isolation', async () => {
    const { isolated, shared } = await tab.evaluate(() => ({ isolated: crossOriginIsolated, shared: typeof SharedArrayBuffer === 'function' }));
    const seen = `crossOriginIsolated ${isolated}, SharedArrayBuffer ${shared}`;
    if (!isolated || !shared) {
      throw new Error(seen);
    }
    return seen;
  });
  if (run.skip.has('compute')) {
    run.checks.push(skippedBySetting('compute'));
    return;
  }
  const { libraries } = run;
  try {
    run.checks.push({ name: 'compute', ok: true, seen: await compute(tab, libraries) });
  } catch (err) {
    // Skipped, rather than failed, when the libraries' bricks it runs couldn't be read
    run.checks.push(libraries.computeFailed(firstLine(err)));
  }
}

/** The compute check: it opens the sample and waits for Python to recompute it, and says how long that took. */
async function compute(tab: Page, libraries: LibrariesUnreadable): Promise<string> {
  const started = Date.now();
  await step('See all samples', () => tab.getByRole('link', { name: /^See all \d+ samples$/ }).click({ timeout: 60_000 }), libraries);
  // The first visit's copy of the home links the site's gallery, whose cards are each one
  // link, with no Open button
  const card = tab.locator('li.card').filter({ hasText: SAMPLE });
  await step(`the card of ${SAMPLE}`, () => card.getByRole('link').click({ timeout: 60_000 }), libraries);
  // Its snapshot first, then Python's charts for the new symbol
  await step('its snapshot', () => tab.locator('#snapshot-shown').waitFor({ state: 'attached', timeout: COMPUTE_MS }), libraries);
  const shown = Math.round((Date.now() - started) / 1000);
  const symbol = tab.getByRole('textbox', { name: 'Symbol' });
  await symbol.fill(SYMBOL);
  await symbol.press('Enter');
  // Each chart's series is named after the symbol, so they all change once the bricks have rerun
  await step(`Python's charts for ${SYMBOL}`, () => tab.getByRole('button', { name: `Show ${SYMBOL}` }).first().waitFor({ timeout: COMPUTE_MS }), libraries);
  const charts = await tab.getByRole('button', { name: `Show ${SYMBOL}` }).count();
  return `${SAMPLE} opened in ${shown} s, and Python recomputed its ${charts} charts for ${SYMBOL}, ${Math.round((Date.now() - started) / 1000)} s in all`;
}

/**
 * The site's pages' checks, in `tab`, at `url`'s origin, where the app's links open them. The
 * redirect is asked for with `header` and not followed, since the header the route adds doesn't
 * reach a redirect's next request.
 */
async function sitePages(tab: Page, url: URL, run: Run, header?: { name: string; value: string }) {
  for (const { name, path, cards } of SITE_PAGES) {
    await check(run, name, async () => {
      const response = await tab.goto(new URL(path, url).href, { waitUntil: 'domcontentloaded' });
      const status = response?.status();
      // The site's page has its own header, and no root for the app
      const site = (await tab.locator('header.site-header').count()) > 0 && (await tab.locator('#root').count()) === 0;
      const shown = await tab.locator('li.card').count();
      const seen = `${path}: HTTP ${status}, ${site ? "the site's page" : "not the site's page"}${cards ? `, ${shown} cards` : ''}`;
      if (status !== 200 || !site || (cards && shown === 0)) {
        throw new Error(seen);
      }
      return seen;
    });
  }
  await check(run, SLASHLESS.name, async () => {
    const from = new URL(SLASHLESS.from, url);
    const response = await tab.context().request.get(from.href, { maxRedirects: 0, ...(header && { headers: { [header.name]: header.value } }) });
    const location = response.headers()['location'];
    const to = location === undefined ? undefined : new URL(location, from);
    const seen = `${SLASHLESS.from}: HTTP ${response.status()}${to === undefined ? ', with no Location' : ` to ${to.origin === from.origin ? to.pathname : to.href}`}`;
    if (![301, 308].includes(response.status()) || to?.origin !== from.origin || to.pathname !== SLASHLESS.to) {
      throw new Error(seen);
    }
    return seen;
  });
}

async function main() {
  const { values } = parseArgs({ options: { url: { type: 'string' }, 'header-file': { type: 'string' }, out: { type: 'string' }, skip: { type: 'string' } } });
  if (values.url === undefined) {
    throw new Error(USAGE);
  }
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const url = new URL(values.url);
  const home = new URL(HOME_SEGMENT, url).href;
  const header = values['header-file'] === undefined ? undefined : readHeader(resolve(cwd, values['header-file']));
  const run: Run = {
    checks: [],
    skip: parseSkip(values.skip ?? process.env.SMOKE_SKIP),
    libraries: new LibrariesUnreadable(defaultRepos(readFileSync(DEFAULT_SOURCES, 'utf8'))),
  };
  const { checks } = run;
  const errors: string[] = [];
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await page(browser, url, errors, run.libraries, header);
    // The page is opened even when its check is skipped, since the app's checks need it
    if (run.skip.has('page')) {
      await tab.goto(home, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    }
    const opened = await check(run, 'page', async () => {
      const response = await tab.goto(home, { waitUntil: 'domcontentloaded' });
      const status = response?.status();
      const headers = (await response?.allHeaders()) ?? {};
      const seen = `HTTP ${status}; COOP ${headers['cross-origin-opener-policy']}, COEP ${headers['cross-origin-embedder-policy']}, CSP ${headers['content-security-policy'] ? 'set' : 'missing'}`;
      if (status !== 200 || headers['cross-origin-opener-policy'] !== 'same-origin' || headers['cross-origin-embedder-policy'] !== 'require-corp' ||
          !headers['content-security-policy']) {
        throw new Error(seen);
      }
      return seen;
    });
    if (!opened) {
      // The rest would only wait for a page that isn't there
      checks.push(...(['isolation', 'compute'] as const).map((name) =>
        run.skip.has(name) ? skippedBySetting(name) : { name, ok: false, seen: 'not run, since the page failed' }));
    } else {
      await isolationAndCompute(tab, run);
    }
    // In a tab of their own, since they aren't the app, and whether or not the app's page opened
    const site = await tab.context().newPage();
    await sitePages(site, url, run, header);
  } finally {
    await browser.close();
  }
  const result = { url: url.origin, ok: checks.every((one) => one.ok), checks, errors };
  const text = JSON.stringify(result, null, 1);
  console.log(text);
  if (values.out !== undefined) {
    writeFileSync(resolve(cwd, values.out), `${text}\n`);
  }
  if (!result.ok) {
    process.exitCode = 1;
  }
}


try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
