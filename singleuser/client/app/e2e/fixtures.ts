// The browser tests' fixtures and helpers. The release that global-setup.ts built is served by
// serveRelease as the README says to host it, with the app's headers, by one server per worker, which
// is baseURL. After each test, every request the browser reported from the test's contexts must have
// stayed on that origin, but for the fake vendors' (VENDOR and OPENAI_VENDOR, which the AI key's tests route), the
// fake git hosts' (GIT_HOSTS, which the repo's test routes), the fake npm registry's
// (NPM_REGISTRY, which the widget install's test serves), the fake site's, with its chat
// frame (siteUrl(), which the hand-off's tests serve), the fake APIs' (FAKE_APIS, which the Link Bricks' test routes),
// the fake Termly's (TERMLY, which the legal pages' test serves)
//  and the samples' web APIs' (SAMPLE_HOSTS, which a test that computes every sample fakes with the answers recorded with their snapshots),
// and the git server on the
// device that a test starts (localGitServer). The fake cloud drives are
// on the release's own origin (fakeDrives), and so is the fake account (fakeAccount).
// No other test's bricks make a request of their own. Each test has its own browser, as the config
// launches it, since each starts Pyodide and caches the release: on CI's runner, WebKit closed
// mid-compute in the ninth test of one browser.
// A failed test logs what its pages logged, the memory its browser's processes took and what
// their workers are doing (worker-states.ts), since CI's traces may be out of reach.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { restoreSigstore, type FakeSigstore, type SavedSigstore } from '@microquant/contracts/provenance-testing';
import { answerKey, readAnswers, RECORDING_ORIGIN } from '@microquant/monoserver/recorded-http';
import { answersFolder } from '@microquant/samples/files';
import { test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { serveRelease, type ReleaseServer } from '../browser/serve.ts';
import { workerStates } from '../browser/worker-states.ts';
import { TERMLY } from '../src/legal.ts';
import { defaultSourcesOn, readDefaultSources } from '../vite/default-sources.ts';
import { FakeAccount } from './account.ts';
import { defaultReposAnswer } from './default-repos.ts';
import { FakeDrives } from './drives.ts';
import { LocalGitServer } from './git-server.ts';

/** The app's folder. */
export const APP = fileURLToPath(new URL('..', import.meta.url));
/** The environment variable that names the release's folder. */
export const RELEASE = 'E2E_RELEASE';
/** The environment variable that names the fake Sigstore's file, whose trusted root the release has. */
export const SIGSTORE = 'E2E_SIGSTORE';

/**
 * Whether the release has default sources: it was built without APP_DEFAULT_SOURCES=off, as the
 * tests run, so a new workspace starts with them, read from the fake GitHub's copy of their repos
 * (default-repos.ts), which every context of the test reaches, and the libraries they hold are
 * named as a source's, such as /brickutils/bricks/txt.uppercase.
 */
export const withDefaultSources = (): boolean => defaultSourcesOn();

/** How many default sources a new workspace starts with, beside its own: none where the release has none. */
export const defaultSourceCount = (): number => (withDefaultSources() ? readDefaultSources().sources.length : 0);

/**
 * Save, on the bar of a library's brick, such as /microquant/brickutils/bricks/txt.uppercase: none
 * where the release has default sources, whose bricks are a read-only source's, and Save without them.
 */
export const libraryBrickSave = (): string[] => (withDefaultSources() ? [] : ['Save']);

/** The page that frames outside widgets, in the app's folder and in the release (widget-frame.e2e.ts). */
export const FRAMES_PAGE = 'e2e/widget-frames.html';
/** The assistant's vendor, which the tests fake. */
export const VENDOR = 'https://api.anthropic.com';
/** Another vendor the assistant calls, OpenAI, which the own key's test of a second provider fakes. */
export const OPENAI_VENDOR = 'https://api.openai.com';
/** GitHub's API and raw files, from which the monoserver reads a repo the user adds, which the tests fake. */
export const GIT_HOSTS = ['https://api.github.com', 'https://raw.githubusercontent.com'] as const;
/** npm's public registry, from which the monoserver downloads a widget package by its name, which the tests fake. */
export const NPM_REGISTRY = 'https://registry.npmjs.org';
/** The APIs that the Link Bricks' test fakes: any site may read the first, and only its own the second. */
export const FAKE_APIS = ['https://rates.example.com', 'https://closed.example.com'] as const;
/**
 * An earlier release of the managed Python environment, which global-setup.ts gives the release as
 * the host's previous one, in its own folder: the app's assets under that name.
 */
export const EARLIER_RELEASE = 'py-2000.01';
/** Its folder in the release. */
export const EARLIER_FOLDER = 'pyodide/0000000000002000/';
/** The environment variable that names the fake site's port, which global-setup.ts builds the release for. */
const SITE_PORT = 'E2E_SITE_PORT';

/** The site that hands off to the release (APP_SITE_URL), which the hand-off's tests serve on a port of their own. */
export const siteUrl = (): string => `http://127.0.0.1:${process.env[SITE_PORT] || '47319'}/`;

/** Whether a timing over its budget fails in `browserName`: with --budgets (run.ts), in Chromium and WebKit, while Firefox only reports. */
export const failsOverBudget = (browserName: string): boolean => !!process.env.E2E_BUDGETS && browserName !== 'firefox';

/** The folder of the release that global-setup.ts built. */
export function releaseFolder(): string {
  const folder = process.env[RELEASE];
  if (!folder) {
    throw new Error(`${RELEASE} names no release: run the tests with npm run e2e`);
  }
  return folder;
}

/** The fake Sigstore whose trusted root the release verifies widget packages' provenance against, to attest a test's own. */
export async function releaseSigstore(): Promise<FakeSigstore> {
  const file = process.env[SIGSTORE];
  if (!file) {
    throw new Error(`${SIGSTORE} names no fake Sigstore: run the tests with npm run e2e`);
  }
  return restoreSigstore(JSON.parse(readFileSync(file, 'utf8')) as SavedSigstore);
}

// A field of a /proc file, such as `VmRSS:  1024 kB`: its text, or its number
const field = (text: string, name: string): string | undefined => new RegExp(`^${name}:\\s+(.*)$`, 'm').exec(text)?.[1];
const number = (text: string, name: string): number => parseInt(field(text, name) ?? '', 10);

// Samples the memory each second, on Linux, until the function it gives, which says how low the
// machine's available memory went and the most that the browser's three largest processes held
function watchMemory(): () => string {
  if (!existsSync('/proc/meminfo')) {
    return () => 'no memory figures on this system';
  }
  const total = number(readFileSync('/proc/meminfo', 'utf8'), 'MemTotal');
  let lowest = Infinity;
  const peaks = new Map<number, { name: string; kib: number }>();
  const sample = (): void => {
    lowest = Math.min(lowest, number(readFileSync('/proc/meminfo', 'utf8'), 'MemAvailable'));
    // The browser's processes are this one's descendants
    const children = new Map<number, number[]>();
    const status = new Map<number, string>();
    for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number)) {
      try {
        const text = readFileSync(`/proc/${pid}/status`, 'utf8');
        const parent = number(text, 'PPid');
        status.set(pid, text);
        children.set(parent, [...(children.get(parent) ?? []), pid]);
      } catch {
        // It ended
      }
    }
    const todo = [...(children.get(process.pid) ?? [])];
    for (let pid = todo.pop(); pid !== undefined; pid = todo.pop()) {
      todo.push(...(children.get(pid) ?? []));
      const text = status.get(pid)!;
      const kib = number(text, 'VmRSS');
      if (kib > (peaks.get(pid)?.kib ?? 0)) {
        peaks.set(pid, { name: field(text, 'Name') ?? String(pid), kib });
      }
    }
  };
  sample();
  const timer = setInterval(sample, 1_000);
  const mib = (kib: number): number => Math.round(kib / 1024);
  return () => {
    clearInterval(timer);
    const largest = [...peaks.values()].sort((a, b) => b.kib - a.kib).slice(0, 3).map(({ name, kib }) => `${name} ${mib(kib)} MiB`);
    return `The machine's available memory went down to ${mib(lowest)} of its ${mib(total)} MiB. The browser's largest processes held at most: ${largest.join(', ') || 'none'}.`;
  };
}

/** The answers that web APIs gave the samples' bricks when their snapshots were recorded, which sampleHosts serves. */
const SAMPLE_ANSWERS = readAnswers(answersFolder());

/** The web APIs that the samples' bricks call, which a test that computes the samples fakes with their recorded answers. */
const SAMPLE_HOSTS = [...new Set([...SAMPLE_ANSWERS.keys()].map((key) => new URL(key.slice(key.indexOf(' ') + 1)).origin))];

/** A fake host's answer to a request: its status, 200 by default, headers and body. */
export interface FakeAnswer {
  status?: number;
  headers: OutgoingHttpHeaders;
  body: string | Buffer;
}

/** How a fake host answers a request to `url`, whose body is `body`. */
export type FakeHostAnswer = (url: URL, request: IncomingMessage, body: Buffer) => FakeAnswer | Promise<FakeAnswer>;

// Answers a request to the samples' web APIs as it was answered when their snapshots were
// recorded: across origins where the API let any site read it, and not otherwise
const sampleAnswer: FakeHostAnswer = (url, request) => {
  const answer = SAMPLE_ANSWERS.get(answerKey(request.method ?? 'GET', url.href));
  if (answer === undefined) {
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: `No recorded answer to ${request.method} ${url.href}` };
  }
  const headers: OutgoingHttpHeaders = { ...answer.headers };
  if (headers['access-control-allow-origin'] === RECORDING_ORIGIN) {
    headers['access-control-allow-origin'] = request.headers.origin ?? 'null';
  }
  return { status: answer.status, headers, body: answer.base64 ? Buffer.from(answer.body, 'base64') : answer.body };
};

// What a fake host answers that no test fakes: GitHub's answer to a repo it doesn't show
const NOT_FAKED: FakeAnswer = { status: 404, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"message":"Not Found"}' };

// The hosts a context fakes, `origins` with `answer`, and with default sources the fake GitHub's
// copy of their repos too, which answers their requests first, so every context's new workspace
// reads them as the release's would, whichever hosts its test fakes
function withDefaultRepos(origins: readonly string[], answer: FakeHostAnswer): [readonly string[], FakeHostAnswer] {
  if (!withDefaultSources()) {
    return [origins, answer];
  }
  const faked = new Set(origins);
  return [
    [...new Set([...origins, ...GIT_HOSTS])],
    (url, request, body) => defaultReposAnswer(url, request) ?? (faked.has(url.origin) ? answer(url, request, body) : NOT_FAKED),
  ];
}

/** Fake HTTPS hosts, as fakeHosts serves them: the options of a context whose requests reach them, and what stops them. */
interface ServedHosts {
  options: BrowserContextOptions;
  close: () => Promise<void>;
}

// Serves `origins` with `answer` behind a proxy on a port of its own, which tunnels only their
// requests, to a server whose certificate, made here, the context accepts; the context's other
// requests, the release's, don't go through the proxy
async function serveFakeHosts(origins: readonly string[], answer: FakeHostAnswer): Promise<ServedHosts> {
  const hosts = origins.map((origin) => new URL(origin).host);
  const keys = mkdtempSync(join(tmpdir(), 'fake-hosts-'));
  const made = spawnSync(
    'openssl',
    ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', `/CN=${hosts[0]}`, '-addext', `subjectAltName=${hosts.map((host) => `DNS:${host}`).join(',')}`, '-keyout', 'key.pem', '-out', 'cert.pem'],
    { cwd: keys, stdio: 'pipe' },
  );
  expect(made.status, `the fake hosts' certificate: ${made.stderr}`).toBe(0);
  const fake = createTlsServer({ key: readFileSync(join(keys, 'key.pem')), cert: readFileSync(join(keys, 'cert.pem')) }, async (request, response) => {
    const sent: Buffer[] = [];
    for await (const chunk of request) sent.push(chunk as Buffer);
    const { status = 200, headers, body } = await answer(new URL(request.url!, `https://${request.headers.host}`), request, Buffer.concat(sent));
    response.writeHead(status, headers).end(body);
  });
  rmSync(keys, { recursive: true, force: true });
  const proxy = createServer((_request, response) => response.writeHead(502).end());
  const tunnels = new Set<Socket>();
  proxy.on('connect', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    if (!hosts.some((host) => request.url === `${host}:443`)) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      return;
    }
    tunnels.add(socket);
    socket.on('close', () => tunnels.delete(socket));
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.unshift(head);
    fake.emit('connection', socket);
  });
  await new Promise<void>((listening) => proxy.listen(0, '127.0.0.1', listening));
  return {
    options: { proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, bypass: '127.0.0.1' }, ignoreHTTPSErrors: true },
    close: () => {
      tunnels.forEach((tunnel) => tunnel.destroy());
      proxy.closeAllConnections();
      return new Promise((closed) => proxy.close(() => closed()));
    },
  };
}

interface TestFixtures {
  /** The test's own browser, which its contexts are in. */
  ownBrowser: Browser;
  /** A new, empty context, whose requests are checked too. */
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  /** Checks the requests of a context, after the test, and keeps what its pages log for a failed test; the test's own context's already. */
  requests: (context: BrowserContext) => void;
  /**
   * Fakes HTTPS `origins`, such as NPM_REGISTRY, with `answer`, until the test ends, for a new
   * context made with the options it gives: its pages' requests and their workers' alike. With
   * default sources, the context reaches their repos on the fake GitHub too (default-repos.ts).
   * A context made with no proxy of its own gets the fake GitHub alone, from newContext.
   * Playwright's WebKit routes no worker's requests (wkWorkers.js), so `context.route` can't fake
   * what the monoserver's worker asks for there.
   */
  fakeHosts: (origins: readonly string[], answer: FakeHostAnswer) => Promise<BrowserContextOptions>;
  /**
   * The fake cloud drives that the release offers, which the release server answers on its
   * own origin until the test ends (drives.ts): each drive's API and its sign-in, for a new context
   * made with FAKE_DRIVES_CONTEXT.
   */
  fakeDrives: FakeDrives;
  /**
   * The fake account that the release offers, Firebase Auth's emulator and the account
   * service, which the release server answers on its own origin until the test ends (account.ts),
   * for a context that FakeAccount.offer asks for it. With fakeDrives too, the release answers both.
   */
  fakeAccount: FakeAccount;
  /**
   * Graph on or off as the viewer last left it, which each dagboard opens with, kept in the
   * app's localStorage as each of the test's contexts starts: off, as most tests open
   * dagboards, unless a test asks for another, or for none, null, as on the first run.
   */
  graphShown: boolean | null;
  /**
   * Whether the test's own context reaches the samples' web APIs (SAMPLE_HOSTS), faked with the
   * answers recorded with their snapshots, as a test that computes those samples needs:
   * off, unless a test asks for them.
   */
  sampleHosts: boolean;
  /**
   * A git server on the device (git-server.ts), which only the app's origin may call, with
   * the token it asks for, until the test ends. Its origin is one the test's requests may reach.
   */
  localGitServer: LocalGitServer;
  /** The origins outside the fixed ones that the test's requests may reach, such as localGitServer's. */
  reachable: Set<string>;
}

/** Where the app keeps whether Graph was last on, as ui-core's GRAPH_SHOWN_KEY. */
export const GRAPH_SHOWN_KEY = 'dagboard-graph-shown';

// Keeps `graphShown` in the app's localStorage, on its origin only, where nothing is kept yet, so
// what the test turns on or off stays across reloads
async function keepGraphShown(context: BrowserContext, origin: string, graphShown: boolean | null): Promise<void> {
  if (graphShown === null) {
    return;
  }
  await context.addInitScript(
    ([key, appOrigin, shown]) => {
      if (location.origin === appOrigin && localStorage.getItem(key) === null) {
        localStorage.setItem(key, String(shown));
      }
    },
    [GRAPH_SHOWN_KEY, origin, graphShown] as const,
  );
}

/** The fakeHosts fixture, for a helper that fakes a host for its test. */
export type FakeHosts = TestFixtures['fakeHosts'];

/**
 * The options of a context that fakes no host of its test's: with default sources, the fake
 * GitHub's copy of their repos, which a new workspace reads; without them, none.
 */
export const defaultRepos = async (fakeHosts: FakeHosts): Promise<BrowserContextOptions> =>
  withDefaultSources() ? fakeHosts([], () => NOT_FAKED) : {};

export const test = base.extend<TestFixtures, { server: ReleaseServer }>({
  server: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const server = await serveRelease(releaseFolder());
      await provide(server);
      await server.close();
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ server }, provide) => {
    await provide(server.url);
  },
  ownBrowser: async ({ playwright, browserName }, provide, testInfo) => {
    const browser = await playwright[browserName].launch();
    // In the log too, since CI's traces may be out of reach
    let closing = false;
    browser.on('disconnected', () => closing || console.log(`${testInfo.title}: the browser closed`));
    await provide(browser);
    closing = true;
    await browser.close();
  },
  graphShown: [false, { option: true }],
  sampleHosts: [false, { option: true }],
  context: async ({ ownBrowser, baseURL, graphShown, sampleHosts, fakeHosts }, provide) => {
    // With default sources, a new workspace reads their repos from the fake GitHub, which fakeHosts adds
    const samples = sampleHosts && SAMPLE_HOSTS.length > 0;
    const context = await ownBrowser.newContext(samples ? await fakeHosts(SAMPLE_HOSTS, sampleAnswer) : await defaultRepos(fakeHosts));
    await keepGraphShown(context, new URL(baseURL!).origin, graphShown);
    await provide(context);
    await context.close();
  },
  // eslint-disable-next-line no-empty-pattern
  reachable: async ({}, provide) => {
    await provide(new Set());
  },
  requests: [
    async ({ context, server, reachable }, provide, testInfo) => {
      const allowed = new Set([new URL(server.url).origin, VENDOR, OPENAI_VENDOR, ...GIT_HOSTS, NPM_REGISTRY, ...FAKE_APIS, new URL(siteUrl()).origin, TERMLY, ...SAMPLE_HOSTS]);
      const outside: string[] = [];
      // The last 40 lines the pages and their workers logged, and the memory, for a failed test to log
      const logged: string[] = [];
      const log = (line: string): void => {
        logged.push(line);
        logged.splice(0, logged.length - 40);
      };
      const memory = watchMemory();
      const watch = (watched: BrowserContext) => {
        watched.on('request', (request) => {
          const url = new URL(request.url());
          if (url.protocol !== 'data:' && url.protocol !== 'blob:' && !allowed.has(url.origin) && !reachable.has(url.origin)) {
            outside.push(request.url());
          }
        });
        watched.on('page', (page) => {
          page.on('crash', () => console.log(`${testInfo.title}: a page crashed`));
          page.on('console', (message) => log(`${message.type()}: ${message.text()}`));
          page.on('pageerror', (error) => log(`pageerror: ${error.message}`));
        });
      };
      watch(context);
      await provide(watch);
      const used = memory();
      if (testInfo.status !== testInfo.expectedStatus) {
        console.log(`${testInfo.title}: the pages logged ${JSON.stringify(logged)}. ${used} The workers: ${await workerStates(context.pages())}`);
      }
      server.offline = false;
      server.link = {};
      expect(outside, 'the requests that left the origin').toEqual([]);
    },
    { auto: true },
  ],
  newContext: async ({ ownBrowser, baseURL, requests, graphShown, fakeHosts }, provide, testInfo) => {
    const contexts: BrowserContext[] = [];
    await provide(async (options) => {
      // A context whose hosts fakeHosts fakes reaches the default sources' repos already
      const hosts = options?.proxy === undefined ? await defaultRepos(fakeHosts) : {};
      const context = await ownBrowser.newContext({ baseURL, timezoneId: 'America/New_York', ...hosts, ...options });
      await keepGraphShown(context, new URL(baseURL!).origin, graphShown);
      requests(context);
      contexts.push(context);
      return context;
    });
    // Before they close, as requests logs once they have
    if (testInfo.status !== testInfo.expectedStatus && contexts.length > 0) {
      console.log(`${testInfo.title}: the new contexts' workers: ${await workerStates(contexts.flatMap((context) => context.pages()))}`);
    }
    await Promise.all(contexts.map((context) => context.close()));
  },
  // eslint-disable-next-line no-empty-pattern
  fakeHosts: async ({}, provide) => {
    const served: ServedHosts[] = [];
    await provide(async (origins, answer) => {
      const fake = await serveFakeHosts(...withDefaultRepos(origins, answer));
      served.push(fake);
      return fake.options;
    });
    await Promise.all(served.map((fake) => fake.close()));
  },
  fakeDrives: async ({ server }, provide) => {
    const drives = new FakeDrives(server.url);
    const before = server.fake;
    server.fake = async (req, res) => (await drives.handle(req, res)) || ((await before?.(req, res)) ?? false);
    await provide(drives);
    server.fake = before;
  },
  localGitServer: async ({ server, reachable }, provide) => {
    const git = await LocalGitServer.start(new URL(server.url).origin, 'e2e-token-of-the-git-server');
    reachable.add(git.origin);
    await provide(git);
    await git.close();
  },
  fakeAccount: async ({ server }, provide) => {
    const account = new FakeAccount(server.url);
    const before = server.fake;
    server.fake = async (req, res) => (await account.handle(req, res)) || ((await before?.(req, res)) ?? false);
    await provide(account);
    server.fake = before;
  },
});

export { expect };

/** test, with its own context reaching the samples' web APIs, faked with their recorded answers, for a test that computes every sample. */
export const sampleTest = test.extend({ sampleHosts: true });

/** Opens sample `file` from its link, which imports it and lands on its dagboard, and waits for its snapshot. */
export async function openSample(page: Page, file: string, url = `/samples/${file}`): Promise<void> {
  await page.goto(url);
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
}

/** Waits for the dagboard's compute to end, which the page marks 2 s after (DashboardComputeFlag), for up to `timeout` ms. */
export async function computed(page: Page, timeout = 120_000): Promise<void> {
  try {
    await page.locator('#finished-computing').waitFor({ state: 'attached', timeout });
  } catch (error) {
    // How far the run got, which tells a stalled compute from a slow one
    const run = await page.locator('[data-tour="dagboard-run-indicator"]').textContent({ timeout: 1_000 }).catch(() => null);
    console.log(`The compute didn't end; the run indicator read ${JSON.stringify(run)}`);
    throw error;
  }
}

/**
 * The dagboard's widgets, as the accessibility tree has them: their titles, series and data ranges.
 * The shown tab's content, which is a tab panel only where the dagboard has a tab list.
 */
export const widgets = (page: Page): Locator => page.locator('[data-tour="tab-input-widgets"]');

/**
 * The aria snapshot of `locator`, each AG Grid in it first told to draw the rows of its viewport's
 * height. A grid reads that height once, as it first draws, and keeps it until it scrolls, so it can
 * draw a row more than its viewport and buffer hold, below them, for seconds in WebKit. A
 * scroll event on its viewport, which scrolls its rows, makes it read the height again, on its next
 * frame.
 */
export async function drawnSnapshot(locator: Locator): Promise<string> {
  await locator.locator('.ag-grid-viewport').evaluateAll((all) => all.forEach((viewport) => viewport.dispatchEvent(new Event('scroll'))));
  return locator.ariaSnapshot();
}

/**
 * The aria snapshot of `locator` once it stops changing: two reads half a second apart that agree,
 * once no widget is loading its code. A widget shows a loading overlay, which the accessibility tree
 * leaves out, until its code loads, half a second or more after a sample shows its snapshot.
 */
export async function settledSnapshot(locator: Locator): Promise<string> {
  await expect(locator.locator('.mantine-LoadingOverlay-root')).toHaveCount(0, { timeout: 30_000 });
  let last = await drawnSnapshot(locator);
  for (;;) {
    await locator.page().waitForTimeout(500);
    const next = await drawnSnapshot(locator);
    if (next === last) {
      return next;
    }
    last = next;
  }
}

/** Waits until the Service Worker controls `page` and holds every file of the release, its rest included, but those left to their first fetch. */
export async function waitForCached(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 120_000 });
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { files } = (await (await fetch('/release.json', { cache: 'no-store' })).json()) as { files: { path: string; lazy?: boolean }[] };
          const cached = await Promise.all(files.filter((file) => !file.lazy).map((file) => caches.match(new URL(file.path, `${location.origin}/`).href)));
          return cached.filter((response) => response === undefined).length;
        }),
      { message: "the release's files that the Service Worker hasn't cached", timeout: 180_000, intervals: [1_000] },
    )
    .toBe(0);
}
