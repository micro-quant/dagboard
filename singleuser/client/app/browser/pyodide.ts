// Runs bricks in the app's Pyodide hosts in a browser, outside npm test and CI:
//   npm run browser:pyodide --workspace @microquant/app [-- --browser chromium|firefox|webkit]
//     [--runs 3] [--mbps 50 --rtt 40] [--out results.json]
// It needs the Pyodide host's assets (npm run build:assets --workspace @microquant/pyodide-host),
// and Playwright's browser, and openssl. It builds the app with check.html, a page that starts the
// app's workers as main.tsx does and lets this script call the monoserver, into a temporary folder.
// Its bricks import the examples library, which the default sources hold, so every context reaches
// the fake GitHub's copy of their repos (default-repos.ts), which a new workspace reads.
// It serves that folder with the app's headers (serve.ts), cross-origin isolated and under its CSP,
// and starts the browser in TZ=America/New_York. Then it checks that:
// - a brick's datetime.now() is UTC, while the page's Date isn't;
// - a temporary brick's requests.get reaches a second server, on another origin, with CORS headers;
// - a cancel interrupts a looping brick, and the same worker then runs the next brick;
// - served without the headers but for the frames' own, so the page isn't cross-origin isolated, a
//   cancel terminates the worker, and a new one runs the next brick.
// And it measures the time from navigation to the first brick's answer, which
// starts a worker, on first visits (each in a new profile) and repeat visits (from the HTTP
// cache), on this machine and over a throttled link; and the memory of the browser's processes,
// before a worker starts, once one is ready and once it has loaded the examples library and scipy,
// and the worker's WebAssembly memory. It prints the results as JSON. A call that the page or the
// browser doesn't answer in 2 minutes fails it, naming the call and saying what each of the
// page's workers is doing (worker-states.ts). The page's and its workers' warnings and errors are
// printed as they come, such as the pool's for a terminated worker.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, mergeConfig } from 'vite';
import { appConfig } from '../vite.config.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import type { Answer } from './check.ts';
import { serveDefaultRepos } from './default-repos.ts';
import type { ServedHosts } from './fake-hosts.ts';
import { serveApp, serveCors, type Server } from './serve.ts';
import { workerStates } from './worker-states.ts';

const APP = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ZONE = 'America/New_York';

// The fake GitHub's copy of the default sources' repos, which every context reaches
let repos: ServedHosts | undefined;
const newContext = (browser: Browser): Promise<BrowserContext> => browser.newContext({ timezoneId: ZONE, ...repos?.options });
const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };

const { values: args } = parseArgs({
  options: {
    browser: { type: 'string', default: 'chromium' },
    runs: { type: 'string', default: '3' },
    mbps: { type: 'string', default: '50' },
    rtt: { type: 'string', default: '40' },
    out: { type: 'string' },
  },
});
const browsers = { chromium, firefox, webkit } as const;
if (!Object.hasOwn(browsers, args.browser)) {
  throw new Error(`--browser is chromium, firefox or webkit, not ${args.browser}`);
}
if (!readdirSync(PYODIDE_ASSETS, { withFileTypes: true }).some((entry) => entry.name === 'pyodide-lock.json')) {
  throw new Error(`${PYODIDE_ASSETS} has no Pyodide assets: run npm run build:assets --workspace @microquant/pyodide-host`);
}

// The proportional set size of every process this one started, the browser's, in MiB
function pssMiB(): number {
  const parents = new Map<number, number>();
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      parents.set(Number(pid), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
    } catch {
      // It ended
    }
  }
  const tree = new Set([process.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, ppid] of parents) {
      if (tree.has(ppid) && !tree.has(pid)) {
        tree.add(pid);
        grew = true;
      }
    }
  }
  tree.delete(process.pid);
  let kib = 0;
  for (const pid of tree) {
    try {
      kib += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0);
    } catch {
      // It ended
    }
  }
  return Math.round(kib / 1024);
}

const mib = (bytes: number) => Math.round((bytes / 2 ** 20) * 10) / 10;

// How long the page and the browser have to answer one call. page.evaluate() has no timeout, and
// WebKit once gave no answer for 53 minutes in CI, so a call that takes longer fails, named
const ANSWER_MS = 120_000;

function bounded<T>(what: string, answer: Promise<T>, page?: Page): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const late = `${what} gave no answer in ${ANSWER_MS / 1000} s`;
      if (page === undefined) {
        reject(new Error(late));
      } else {
        void workerStates([page]).then((states) => reject(new Error(`${late}. The workers: ${states}`)));
      }
    }, ANSWER_MS);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

async function open(context: BrowserContext, server: Server): Promise<Page> {
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'warning' || message.type() === 'error') {
      console.error(`The page's ${message.type()}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => console.error(`The page's uncaught error: ${error.message}`));
  await page.goto(`${server.url}browser/check.html`);
  await page.waitForFunction(() => window.monoserver !== undefined);
  return page;
}

const call = (page: Page, method: string, body: unknown, cancelAfterMs?: number, what = method): Promise<Answer> =>
  bounded(what, page.evaluate(([m, b, c]) => window.monoserver.call(m, b, c), [method, body, cancelAfterMs] as const), page);

// The time since navigation once the first brick has answered, which starts a worker
const ready = (page: Page): Promise<number> => bounded('the first brick', page.evaluate(() => window.monoserver.ready()), page);

// Saves a temporary brick, and gives a function that computes it with `inputs`, and gives its one output
async function brick(page: Page, name: string, code: string) {
  const saved = await call(page, 'mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: `_private/${name}`, code, runtimeEnvId: PYODIDE } }, undefined, `saving ${name}`);
  if (!saved.ok) {
    throw new Error(`could not save ${name}: ${JSON.stringify(saved)}`);
  }
  return async (inputs: Record<string, unknown> = {}, cancelAfterMs?: number) => {
    const answer = await call(page, 'mq.faasd.FunctionService/Compute', {
      functionId: `_private/${name}`, inputs: { items: Object.entries(inputs).map(([key, value]) => ({ name: key, value })) },
    }, cancelAfterMs, `the brick ${name}`);
    if (!answer.ok) {
      return answer;
    }
    const response = answer.response as { outputs?: { items?: { value?: { scalar?: Record<string, unknown> } }[] }; error?: { message: string } };
    return response.error?.message ?? Object.values(response.outputs?.items?.[0]?.value?.scalar ?? {})[0];
  };
}

// A visit: until the first brick answers, with what it downloaded
async function visit(context: BrowserContext, server: Server) {
  server.sent(true);
  const page = await open(context, server);
  const readyMs = await ready(page);
  const sent = server.sent(true);
  await page.close();
  return { readyMs, downloadMiB: mib(sent.reduce((n, request) => n + request.bytes, 0)), requests: sent.length };
}

async function checks(browser: Browser, server: Server, bare: Server, cors: Server) {
  const context = await newContext(browser);
  const page = await open(context, server);
  const isolated = await page.evaluate(() => crossOriginIsolated);

  const now = await brick(page, 'now', `import time
from datetime import datetime, timezone


def handle() -> str:
    offset = datetime.now() - datetime.now(timezone.utc).replace(tzinfo=None)
    return f"{time.timezone} {time.altzone} {round(offset.total_seconds())}"
`);
  const utc = { brick: await now(), page: await page.evaluate(() => new Date().getTimezoneOffset()) };

  const get = await brick(page, 'get', 'import requests\n\n\ndef handle(url: str) -> str:\n    return requests.get(url).text\n');
  const url = `${cors.url}from-a-brick`;
  const request = { answer: await get({ url: { scalar: { string: url } } }), received: cors.sent().map(({ path }) => path) };

  const cancel = await cancelLoop(page);
  await context.close();

  // Without the isolation headers, the pool can't interrupt
  const bareContext = await newContext(browser);
  const barePage = await open(bareContext, bare);
  const withoutHeaders = { crossOriginIsolated: await barePage.evaluate(() => crossOriginIsolated), cancel: await cancelLoop(barePage) };
  await bareContext.close();

  const results = { crossOriginIsolated: isolated, utc, request, cancel, withoutHeaders };
  const passed = {
    utc: utc.brick === '0 0 0' && utc.page !== 0,
    request: request.answer === 'hello from /from-a-brick' && request.received.includes('/from-a-brick'),
    cancel: isolated && (cancel.cancelled as { aborted?: string }).aborted === 'TimeoutError' && cancel.next === 'before',
    cancelWithoutHeaders:
      !withoutHeaders.crossOriginIsolated && (withoutHeaders.cancel.cancelled as { aborted?: string }).aborted === 'TimeoutError' && withoutHeaders.cancel.next === 'a new worker',
  };
  return { ...results, passed };
}

// Cancels a looping brick, and gives which worker ran the next brick: the same one, which kept what
// the brick before the loop set, after an interrupt, or a new one after the pool terminated it
async function cancelLoop(page: Page) {
  const mark = await brick(page, 'mark', 'import builtins\n\n\ndef handle() -> str:\n    builtins.marked = "before"\n    return builtins.marked\n');
  const loop = await brick(page, 'loop', 'def handle() -> str:\n    while True:\n        pass\n');
  const marked = await brick(page, 'marked', 'import builtins\n\n\ndef handle() -> str:\n    return getattr(builtins, "marked", "a new worker")\n');
  await mark();
  const cancelled = await loop({}, 1_000);
  const started = Date.now();
  return { cancelled, next: await marked(), nextMs: Date.now() - started };
}

async function measure(browser: Browser, local: Server, remote: Server | undefined) {
  const runs = Number(args.runs);
  const firstVisits = [];
  const repeatVisits = [];
  let context: BrowserContext | undefined;
  // One visit so the server has compressed every file once, which no measurement pays for
  context = await newContext(browser);
  await visit(context, local);
  await context.close();
  for (let i = 0; i < runs; i++) {
    await context?.close();
    context = await newContext(browser);
    firstVisits.push(await visit(context, local));
  }
  for (let i = 0; i < runs; i++) {
    repeatVisits.push(await visit(context!, local));
  }
  await context?.close();

  let network;
  if (remote !== undefined) {
    context = await newContext(browser);
    network = { mbps: Number(args.mbps), rttMs: Number(args.rtt), first: await visit(context, remote), repeat: await visit(context, remote) };
    await context.close();
  }

  context = await newContext(browser);
  const page = await open(context, local);
  const pss = { page: pssMiB(), ready: 0, examples: 0 };
  await ready(page);
  pss.ready = pssMiB();
  // The worker's WebAssembly memory
  const heap = await brick(page, 'heap', 'import pyodide_js\n\n\ndef handle() -> float:\n    return pyodide_js._module.HEAP8.length / 2 ** 20\n');
  const heapMiB = { ready: await heap(), examples: 0 };
  const scipy = await brick(page, 'scipy', 'import examples.stats.ols\nimport scipy\n\n\ndef handle() -> str:\n    return scipy.__version__\n');
  const loaded = await scipy();
  pss.examples = pssMiB();
  heapMiB.examples = await heap() as number;
  const memory = { pssMiB: pss, heapMiB, scipy: loaded };
  await context.close();
  return { firstVisits, repeatVisits, network, memory };
}

const out = mkdtempSync(join(tmpdir(), 'app-pyodide-'));
const servers: Server[] = [];
let browser: Browser | undefined;
try {
  console.error(`Building the app with browser/check.html into ${out}`);
  await build({
    ...mergeConfig(appConfig(), {
      root: APP,
      logLevel: 'error',
      build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(APP, 'index.html'), check: join(APP, 'browser', 'check.html') } } },
    }),
    configFile: false,
  });
  repos = await serveDefaultRepos();
  const local = await serveApp(out);
  const bare = await serveApp(out, { headers: 'frames' });
  const remote = Number(args.mbps) > 0 ? await serveApp(out, { mbps: Number(args.mbps), rttMs: Number(args.rtt) }) : undefined;
  const cors = await serveCors();
  servers.push(local, bare, cors, ...(remote ? [remote] : []));
  browser = await browsers[args.browser as keyof typeof browsers].launch({ headless: true, env: { ...process.env, TZ: ZONE } });
  console.error(`Running the checks in ${args.browser} ${browser.version()}`);
  const result = { browser: `${args.browser} ${browser.version()}`, checks: await checks(browser, local, bare, cors), ...(await measure(browser, local, remote)) };
  console.log(JSON.stringify(result, null, 1));
  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify(result, null, 1)}\n`);
  }
  if (!Object.values(result.checks.passed).every(Boolean)) {
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  const closed = await bounded('closing the browser', browser?.close() ?? Promise.resolve()).then(() => true, (err: unknown) => {
    console.error(String(err));
    return false;
  });
  rmSync(out, { recursive: true, force: true });
  if (closed) {
    await Promise.all([...servers.map((server) => server.close()), repos?.close()]);
  } else {
    // Its connections keep the servers open, and its process this one
    process.exit(1);
  }
}
