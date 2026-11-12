// The app in an AI client's frame, in Chromium, outside npm test and CI:
//   npm run browser:mcp-app --workspace @microquant/app [-- --headed] [--dist <a build>] [--step 180]
// It needs the Pyodide host's assets (npm run build:assets --workspace @microquant/pyodide-host),
// and Playwright's browser. It builds the app into a temporary folder and serves it with its
// headers (serve.ts) on one site, app.localhost, as dagboard.ai would. A fake client's page is on
// a second, host.localhost, and its sandbox on a third, sandbox.localhost, which sends Claude's frame policy
// for the app's files, as Claude's docs and Anthropic's answers give it: no frame but blob: and
// data: ones, workers from blob: URLs only, and scripts, styles and requests only from the app's
// files beside its own origin. The sandbox puts the UI resource's page (appResourceHtml) in a frame
// of its own origin, and relays the MCP Apps messages both ways, as the extension's sandbox proxy
// does. Each tool call gets a new frame, as Claude mounts one per call. It checks that:
// - a call of compute_dag with a sample's dagboard runs its bricks in the Pyodide hosts' frame, a
//   blob: document in an opaque origin, and hands the model the results, with a message that
//   starts its next turn, in the client's dark theme;
// - a save_dagboard waits for the user, saves once they confirm, and is in the workspace in a
//   later frame, where list_dagboards and the app's own tools, as the draft's tools/call, list it;
// - the sidebar's Samples opens the site's gallery on the app's host through the client
//   (ui/open-link), and the frame keeps the app;
// - a save in the frame, once the dagboard has computed, keeps its picture, which its card on the
//   home shows, in the theme's colours;
// - a declined write runs nothing and tells the model so;
// - a call shown again, as when the client shows the conversation again, doesn't run again;
// - an import: start_import has the user pick a notebook and its data file, which go in the
//   workspace, a later frame analyses the notebook it kept, as it does a module whose text the
//   model passes, and import_bundle checks the saved dagboard and shows the report;
// - a workbook's import: the user picks a workbook, with no data files, analyze_sheet puts its
//   tables in the workspace, and a brick reads one there, whose rows call_function withholds;
// - create_widget makes a Viz Brick once the user confirms it, and the panel names it, and
//   a later frame's get_widget reads it as the user's own;
// - the hosted endpoint's account: a dagboard opened from the account loads into the frame
//   with the user's own brick it uses, which a later frame runs; a save the user confirms goes
//   to the account, through the client's tools/call, with that brick; and a delete from the
//   account waits for the user, then goes to the account;
// - nothing breaks the frame's policy;
// - in a second client, whose sandbox sends the MCP Apps extension's reference policy, which allows
//   no worker or frame from a blob: URL, the frame runs nothing, and gives the model and the user
//   the link that opens the call at the app's files instead, which the client opens; and
//   in a third, with Claude's policy but `frame-src 'none'`, it says at once that Python's frame
//   can't show, from the policy's refusal rather than after the check's wait.
// A step that the frame doesn't take in 3 minutes (--step) fails it, naming the step. --dist serves a
// build of the app's rather than building one. The page's and its
// workers' warnings and errors are printed as they come.
// The sample's bricks are the default sources' libraries', which a new workspace reads from their
// repos on GitHub: the frame's policy lets it reach the app's files alone, so where the client's
// policy doesn't name GitHub's hosts, the frame's workspace can't read them, and the steps that
// compute the sample fail on its missing bricks.
import { readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APP_OPERATIONS, appResourceHtml } from '@microquant/contracts/mcp-app';
import { chromium, type Browser, type Page } from 'playwright';
import { build, mergeConfig, runnerImport } from 'vite';
import { PROBLEMS } from '../src/mcp-app/support.ts';
import { appConfig } from '../vite.config.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import { serveApp, type Server } from './serve.ts';

const APP = resolve(fileURLToPath(new URL('..', import.meta.url)));
// A sample's dagboard, with the app's ids for the library bricks its file names by relative
// reference. Vite's module runner loads it, since Node can't import the contracts' TypeScript.
const DAGBOARDS = createRequire(import.meta.url).resolve('@microquant/samples/dagboards');
const { module: dagboards } = await runnerImport<typeof import('@microquant/samples/dagboards')>(DAGBOARDS, { root: dirname(DAGBOARDS), logLevel: 'error' });
const SAMPLE: unknown = dagboards.readDagboard({ id: 'Prices and indicators' });
// The dagboard the model saves, by the name people see, as the operations take and give it
const SAVED = 'Prices';
// bridge-core's sample notebook and its data file, and its sample workbook
const NOTEBOOKS = join(APP, '..', '..', '..', 'common', 'workers', 'py', 'tests', 'analysis', 'notebooks');
const WORKBOOK = join(APP, '..', '..', '..', 'common', 'workers', 'py', 'tests', 'analysis', 'workbooks', 'sales.xlsx');
// A brick that reads the workbook's Orders table where analyze_sheet puts it
const REVENUE = 'import pandas as pd\n\n\ndef handle():\n    orders = pd.read_csv("data/sales/Orders.csv")\n    return orders["Units"] * orders["Price"]\n';
// A Viz Brick that create_widget makes, as its arguments give it
// The hosted endpoint's account: a dagboard of one of the user's own bricks, as the endpoint
// opens it from the account, and the brick
const ACCOUNT_BRICK = { name: 'account_answer', code: 'def handle() -> float:\n    """The answer."""\n    return 42.0\n' };
const ACCOUNT_DAGBOARD = JSON.stringify({ dag: { nodes: { '1': { function: { functionId: ACCOUNT_BRICK.name } } } } });
const BARS = {
  kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [{ name: '', label: null, type: 'float', container: 'series', default_json: null }],
  outputs: [], settings: [], layout: { w: 8, h: 5 }, script: 'connect(({ inputs }) => { document.body.textContent = String(inputs[""]); });\n', stylesheet: null,
};

const { values: args } = parseArgs({
  options: { headed: { type: 'boolean', default: false }, dist: { type: 'string' }, step: { type: 'string', default: '180' } },
});
// The longest a step may take
const STEP_MS = Number(args.step) * 1000;
if (!readdirSync(PYODIDE_ASSETS, { withFileTypes: true }).some((entry) => entry.name === 'pyodide-lock.json')) {
  throw new Error(`${PYODIDE_ASSETS} has no Pyodide assets: run npm run build:assets --workspace @microquant/pyodide-host`);
}

/** Claude's frame policy, with the app's files at `app` as the resource's resourceDomains and connectDomains. */
const claudePolicy = (app: string): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: ${app}`,
    `style-src 'self' 'unsafe-inline' blob: data: ${app}`,
    `img-src 'self' data: blob: ${app}`,
    `font-src 'self' data: blob: ${app}`,
    `media-src 'self' data: blob: ${app}`,
    `connect-src 'self' ${app}`,
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data:",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');

/**
 * The MCP Apps extension's reference frame policy, with the app's files at `app`: no `worker-src`,
 * so workers fall back to `script-src`, which has no blob:, and `frame-src 'none'`.
 */
const referencePolicy = (app: string): string =>
  [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${app}`,
    `style-src 'self' 'unsafe-inline' ${app}`,
    `connect-src 'self' ${app}`,
    `img-src 'self' data: ${app}`,
    `font-src 'self' ${app}`,
    `media-src 'self' data: ${app}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');

// The sandbox proxy: the resource's page in a frame of the sandbox's origin, which keeps its policy,
// and the messages relayed between it and the client's page
const SANDBOX = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>html, body, iframe { margin: 0; border: 0; width: 100%; height: 100%; display: block; }</style>
  </head>
  <body>
    <script>
      const inner = document.createElement('iframe');
      inner.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      window.addEventListener('message', (event) => {
        if (event.source === window.parent) {
          if (event.data && event.data.method === 'ui/notifications/sandbox-resource-ready') {
            inner.srcdoc = event.data.params.html;
            document.body.append(inner);
          } else {
            inner.contentWindow?.postMessage(event.data, '*');
          }
        } else if (event.source === inner.contentWindow) {
          window.parent.postMessage(event.data, '*');
        }
      });
      window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, '*');
    </script>
  </body>
</html>
`;

// The client's page: showCall() mounts a frame for a tool call and answers it as a host does,
// keeping what the app sends in window.calls; callAppTool() sends the draft's tools/call to the frame
// JSON in a script element, which can't hold </script>
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

const host = (sandbox: string, resource: string) => `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>A fake AI client</title></head>
  <body>
    <div id="frames"></div>
    <script type="module">
      const SANDBOX = ${scriptJson(sandbox)};
      const RESOURCE = ${scriptJson(resource)};
      window.calls = [];
      let current;
      window.showCall = ({ name, args, call, theme = 'light', id, structured = {} }) => {
        const record = { name, initialized: false, modelContext: [], messages: [], sizes: [], appTools: [], serverTools: [], refused: [], opened: [] };
        window.calls.push(record);
        const frame = document.createElement('iframe');
        frame.src = SANDBOX;
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
        frame.style = 'width: 1100px; height: 640px; border: 0';
        let nextId = 1;
        const pending = new Map();
        const post = (message) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, new URL(SANDBOX).origin);
        const answer = (id, result) => post({ id, result });
        window.addEventListener('message', (event) => {
          if (event.source !== frame.contentWindow || event.source === null) return;
          const message = event.data;
          switch (message.method) {
            case 'ui/notifications/sandbox-proxy-ready':
              return post({ method: 'ui/notifications/sandbox-resource-ready', params: { html: RESOURCE } });
            case 'ui/initialize':
              record.appInfo = message.params.appInfo;
              record.appCapabilities = message.params.appCapabilities;
              return answer(message.id, {
                protocolVersion: message.params.protocolVersion,
                hostInfo: { name: 'Claude', version: 'fake' },
                hostCapabilities: { openLinks: {}, updateModelContext: { text: {} }, message: { text: {} } },
                hostContext: { theme, displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], toolInfo: { id, tool: { name } } },
              });
            case 'ui/notifications/initialized':
              record.initialized = true;
              post({ method: 'ui/notifications/tool-input', params: { arguments: args } });
              return post({
                method: 'ui/notifications/tool-result',
                params: { content: [{ type: 'text', text: "dagboard.ai runs it in the user's browser." }], structuredContent: { ...structured, operation: name, call } },
              });
            case 'ui/update-model-context':
              record.modelContext.push(message.params);
              return answer(message.id, {});
            case 'ui/message':
              record.messages.push(message.params);
              return answer(message.id, {});
            case 'ui/request-display-mode':
              return answer(message.id, { mode: message.params.mode });
            case 'ui/open-link':
              record.opened.push(message.params.url);
              return answer(message.id, {});
            case 'ui/notifications/size-changed':
              return void record.sizes.push(message.params);
            case 'tools/call':
              // One of the endpoint's tools, which a host passes on to the server
              record.serverTools.push(message.params);
              return answer(message.id, { content: [{ type: 'text', text: 'Done in the account.' }], isError: false });
            case undefined: {
              const call = pending.get(message.id);
              pending.delete(message.id);
              return call?.(message);
            }
            default:
              if (message.id !== undefined) {
                record.refused.push(message.method);
                post({ id: message.id, error: { code: -32601, message: 'no ' + message.method } });
              }
          }
        });
        current = (method, params) => new Promise((resolve) => {
          const id = 'host-' + nextId++;
          pending.set(id, resolve);
          post({ id, method, params });
        });
        document.getElementById('frames').replaceChildren(frame);
      };
      window.callAppTool = async (name, args) => {
        const listed = await current('tools/list', {});
        const called = await current('tools/call', { name, arguments: args });
        window.calls.at(-1).appTools.push({ listed, called });
        return called;
      };
    </script>
  </body>
</html>
`;

async function serveText(handle: (path: string) => { type: string; body: string; headers?: Record<string, string> } | undefined): Promise<Server> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const found = handle(new URL(req.url ?? '/', 'http://host').pathname);
    if (found === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': found.type, 'Cache-Control': 'no-cache', ...found.headers }).end(found.body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    sent: () => [],
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

/** `server`'s URL under `name`, which the browser maps to the loopback. */
const named = (server: Server, name: string) => server.url.replace('127.0.0.1', `${name}.localhost`);

interface CallRecord {
  initialized: boolean;
  appInfo?: { name: string };
  appCapabilities?: { availableDisplayModes?: string[]; tools?: unknown };
  modelContext: { content: { type: string; text: string }[] }[];
  messages: { role: string; content: { type: string; text: string }[] }[];
  sizes: { width: number; height: number }[];
  appTools: { listed: { result?: { tools: { name: string }[] } }; called: { result?: { content: { text: string }[]; isError: boolean } } }[];
  serverTools: { name: string; arguments: Record<string, unknown> }[];
  refused: string[];
  opened: string[];
}

declare global {
  interface Window {
    calls: CallRecord[];
    showCall(call: { name: string; args: unknown; call: string; theme?: 'light' | 'dark'; id?: string; structured?: Record<string, unknown> }): void;
    callAppTool(name: string, args: unknown): Promise<unknown>;
  }
}

/** Waits for what `test` says of the call at `index`, naming `step` if it doesn't come. */
async function waitFor(page: Page, step: string, index: number, test: string) {
  try {
    await page.waitForFunction(`(() => { const call = window.calls[${index}]; return call !== undefined && (${test}); })()`, undefined, { timeout: STEP_MS, polling: 250 });
  } catch (error) {
    // What the panel says, and what the client heard
    const panel = await view(page).getByRole('status', { name: "dagboard.ai's calls" }).innerText({ timeout: 5000 }).catch(() => '(no panel)');
    const heard = JSON.stringify(await page.evaluate((at) => window.calls[at], index)).slice(0, 2000);
    const shot = join(tmpdir(), 'mcp-app-failure.png');
    await page.screenshot({ path: shot }).catch(() => undefined);
    const body = (await view(page).locator('body').innerHTML({ timeout: 5000 }).catch(() => '(no body)')).slice(0, 3000);
    console.error(`The page as it failed, in ${shot}. The frame's body: ${body}`);
    for (const frame of page.frames()) {
      const errors = await frame.evaluate(() => (globalThis as { __errors?: string[] }).__errors).catch((e: unknown) => [`(can't read: ${String(e)})`]);
      console.error(`${frame.url()}: ${JSON.stringify(errors)}`);
    }
    throw new Error(`${step}: the frame didn't, in ${STEP_MS / 1000} s (${error instanceof Error ? error.message.split('\n')[0] : String(error)}).\nThe panel: ${panel}\nThe client heard: ${heard}\nThe frames: ${page.frames().map((frame) => frame.url()).join(', ')}`, { cause: error });
  }
}

const record = (page: Page, index: number) => page.evaluate((at) => window.calls[at]!, index);
const text = (blocks: { text: string }[]) => blocks.map((block) => block.text).join('\n');
// The app's frame, inside the sandbox's
const view = (page: Page) => page.frameLocator('#frames iframe').frameLocator('iframe');

function check(condition: unknown, what: string): asserts condition {
  if (!condition) {
    throw new Error(`Failed: ${what}`);
  }
  console.error(`ok: ${what}`);
}

async function checks(browser: Browser, hostUrl: string) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const refused: string[] = [];
  page.on('console', (message) => {
    const said = message.text();
    if (/Refused to|Content Security Policy/i.test(said)) {
      refused.push(said);
    }
    if (message.type() === 'error' || message.type() === 'warning' || process.env.MCP_APP_VERBOSE) {
      console.error(`[${message.type()}] ${said}`);
    }
  });
  page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));
  // Every frame's uncaught errors, which reach no listener of the page's otherwise
  await page.addInitScript(() => {
    const errors: string[] = ((globalThis as { __errors?: string[] }).__errors = []);
    const said = (text: string) => {
      errors.push(text);
      console.error(text);
    };
    addEventListener('error', (event) => said(`uncaught in ${location.href}: ${event.message} ${event.error?.stack ?? ''}`));
    addEventListener('unhandledrejection', (event) => said(`unhandled in ${location.href}: ${event.reason?.stack ?? event.reason}`));
  });
  await page.goto(hostUrl);

  // A sample's dagboard, computed in the user's browser, in the client's dark theme
  await page.evaluate((sample) => window.showCall({ name: 'compute_dag', args: { dagboard_json: JSON.stringify(sample) }, call: 'c1', theme: 'dark', id: 'tool-1' }), SAMPLE);
  await waitFor(page, 'connecting', 0, 'call.initialized');
  let call = await record(page, 0);
  check(call.appInfo?.name === 'dagboard.ai', 'the app says it is dagboard.ai');
  check(JSON.stringify(call.appCapabilities?.availableDisplayModes) === '["inline","fullscreen"]' && call.appCapabilities?.tools !== undefined, 'it offers inline and full screen, and its own tools');
  await waitFor(page, 'computing the sample', 0, 'call.messages.length > 0');
  call = await record(page, 0);
  const computed = text(call.modelContext.at(-1)!.content);
  check(computed.startsWith("dagboard.ai ran compute_dag in the user's browser. Its output:\n"), `the model gets compute_dag's output (${computed.slice(0, 300)})`);
  // The output, or its first MODEL_CONTEXT_LIMIT characters
  const shown = computed.slice(computed.indexOf('\n') + 1);
  const cut = /\n… \((\d+) more characters cut\)$/.exec(shown);
  const nodes = new Set([...shown.matchAll(/\{"id":(\d+),"results":/g)].map(([, id]) => id));
  check(nodes.size >= 2 && !shown.includes('"error":'), `the sample's nodes computed with no error, ${nodes.size} of them in what the model gets${cut ? `, cut with ${cut[1]} more characters` : ''}`);
  check(text(call.messages[0]!.content) === 'dagboard.ai ran “Compute a dagboard”.' && call.messages[0]!.role === 'user', 'a message starts the model’s next turn');
  check(call.sizes.some(({ height }) => height === 640), 'it tells the client its height');
  const frames = page.frames().map((frame) => frame.url());
  check(frames.some((url) => url.startsWith('blob:')), "the Pyodide hosts' frame is a blob: document");
  const sandboxed = await view(page).locator('iframe[sandbox="allow-scripts"]').count();
  check(sandboxed >= 1, 'the sandbox attribute puts it in an opaque origin');
  const scheme = await view(page).locator('html').getAttribute('data-mantine-color-scheme');
  check(scheme === 'dark', "the app takes the client's theme");
  check(await view(page).getByRole('button', { name: 'Open AI assistant' }).count() === 0, "the app's own assistant isn't there");

  // A write waits for the user, and runs once they confirm it
  await page.evaluate((sample) => window.showCall({ name: 'save_dagboard', args: { resource_id: 'Prices', dagboard_json: JSON.stringify(sample) }, call: 'c2' }), SAMPLE);
  await view(page).getByRole('button', { name: 'Save it' }).waitFor({ timeout: STEP_MS });
  call = await record(page, 1);
  check(call.modelContext.length === 0, 'nothing runs before the user confirms');
  await view(page).getByRole('button', { name: 'Save it' }).click();
  await waitFor(page, 'saving', 1, 'call.messages.length > 0');
  call = await record(page, 1);
  check(text(call.modelContext.at(-1)!.content).includes(`"resource_id":"${SAVED}"`), 'the model gets the saved id');

  // The frame opened the saved dagboard, which computes; a change saved in the frame keeps its picture
  await view(page).locator('#finished-computing').waitFor({ state: 'attached', timeout: STEP_MS });
  await view(page).locator('[data-tour="dagboard-toolbar-edit"]').click();
  await view(page).locator('[data-tour="tab-new-tab"]').click();
  await view(page).locator('[data-tour="save-dashboard-button"]').click();
  const saveForm = view(page).locator('[data-tour="save-dashboard-form-save-button"]');
  await saveForm.click();
  await saveForm.waitFor({ state: 'detached', timeout: STEP_MS });
  await view(page).locator('[data-tour="dagboard-toolbar-home"]').click();
  const picture = view(page).locator('.dashboard-card', { hasText: 'Prices' }).locator('[data-picture="chart"]');
  await picture.waitFor({ timeout: STEP_MS });
  check(await picture.count() === 1, "a save in the frame after a compute keeps the dagboard's picture, which its card on the home shows");
  const tint = await view(page).locator('html').evaluate((html) => getComputedStyle(html).getPropertyValue('--app-tint').trim());
  check(tint !== '', `the frame has the theme's colours (--app-tint is ${tint || 'unset'})`);

  // A later frame has it, through its own tools too
  await page.evaluate(() => window.showCall({ name: 'list_dagboards', args: {}, call: 'c3' }));
  await waitFor(page, 'listing', 2, 'call.messages.length > 0');
  call = await record(page, 2);
  check(text(call.modelContext.at(-1)!.content).includes(`"${SAVED}"`), 'a later frame lists the saved dagboard');
  await page.evaluate(() => window.callAppTool('list_dagboards', {}));
  call = await record(page, 2);
  const [tools] = call.appTools;
  check(tools?.listed.result?.tools.length === APP_OPERATIONS.length, `tools/list gives the ${APP_OPERATIONS.length} operations`);
  check(tools?.called.result?.isError === false && text(tools.called.result.content).includes(`"${SAVED}"`), "tools/call answers the operation's output");

  // The sidebar's Samples, the site's gallery, opens on the app's host through the client, and the frame keeps the app
  await view(page).getByRole('link', { name: 'Samples' }).first().click({ timeout: STEP_MS });
  await waitFor(page, 'opening the gallery', 2, 'call.opened.length > 0');
  call = await record(page, 2);
  check(/^http:\/\/app\.localhost:\d+\/samples\/$/.test(call.opened[0] ?? ''), `the gallery opens on the app's host (${call.opened.join(', ')})`);
  check(await view(page).getByRole('link', { name: 'Samples' }).count() > 0, 'and the frame keeps the app');

  // A declined write runs nothing
  await page.evaluate(() => window.showCall({ name: 'create_function', args: { name: 'nope', code: 'def handle() -> int:\n    return 1\n', runtime: 'microquant/pyodide' }, call: 'c4' }));
  await view(page).getByRole('button', { name: "Don't" }).click({ timeout: STEP_MS });
  await waitFor(page, 'declining', 3, 'call.messages.length > 0');
  call = await record(page, 3);
  check(text(call.modelContext.at(-1)!.content) === "The user declined create_function, so dagboard.ai didn't run it.", 'the model hears the user declined');
  check(text(call.messages[0]!.content) === 'I declined “Create a brick”.', 'and a message says so');

  // The first call, shown again, doesn't run again
  await page.evaluate((sample) => window.showCall({ name: 'compute_dag', args: { dagboard_json: JSON.stringify(sample) }, call: 'c1', id: 'tool-1' }), SAMPLE);
  await view(page).getByText('It ran earlier in this conversation.').waitFor({ timeout: STEP_MS });
  await page.waitForTimeout(2000);
  call = await record(page, 4);
  check(call.modelContext.length === 0 && call.messages.length === 0, 'a call shown again runs nothing and says nothing');

  // An import: the user picks a notebook and its data file, which a later frame reads
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: null }, call: 'c5' }));
  await view(page).getByRole('button', { name: 'Start' }).waitFor({ timeout: STEP_MS });
  await view(page).locator('input[type="file"]').nth(0).setInputFiles(join(NOTEBOOKS, 'sales_report.ipynb'));
  await view(page).locator('input[type="file"]').nth(1).setInputFiles(join(NOTEBOOKS, 'sales.csv'));
  await view(page).getByRole('button', { name: 'Start' }).click();
  await waitFor(page, 'starting the import', 5, 'call.messages.length > 0');
  call = await record(page, 5);
  const started = text(call.modelContext.at(-1)!.content);
  check(started.includes('"specialist":"notebook"') && started.includes('# Importing code in an AI client'), 'start_import gives the model the files and the instructions');
  check(started.includes('"path":"sales_report/sales.csv"'), "and the data file's path in the workspace");
  const startedLine = view(page).getByText('Importing sales_report.ipynb, with 1 data file in data/sales_report/.');
  await startedLine.waitFor({ timeout: STEP_MS });
  check(await startedLine.isVisible(), 'the panel says what it started');
  await page.evaluate(() => window.showCall({ name: 'analyze_code', args: { file: 'sales_report.ipynb' }, call: 'c6' }));
  await waitFor(page, 'analysing the notebook', 6, 'call.messages.length > 0');
  call = await record(page, 6);
  const analysed = text(call.modelContext.at(-1)!.content);
  check(analysed.startsWith("dagboard.ai ran analyze_code in the user's browser. Its output:\n{\"schemaVersion\""), `a later frame analyses the notebook kept, in Pyodide (${analysed.slice(0, 200)})`);

  // Or the model passes a module's text, which the app takes without asking, in place of the notebook
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: [{ name: 'double.py', text: 'def double(x: float) -> float:\n    return 2 * x\n' }] }, call: 'c7' }));
  await waitFor(page, "starting an import of the model's text", 7, 'call.messages.length > 0');
  call = await record(page, 7);
  check(text(call.modelContext.at(-1)!.content).includes('"specialist":"python"'), 'start_import takes a module the model passes, without asking');
  await page.evaluate(() => window.showCall({ name: 'analyze_code', args: { file: 'double.py' }, call: 'c8' }));
  await waitFor(page, 'analysing the module', 8, 'call.messages.length > 0');
  call = await record(page, 8);
  const module = text(call.modelContext.at(-1)!.content);
  check(module.includes('"schemaVersion"') && module.includes('"name":"double.py"'), `a later frame analyses the module, in Pyodide (${module.slice(0, 200)})`);

  // import_bundle checks the saved dagboard without asking, opens it, and shows the report
  await page.evaluate((id) => window.showCall({ name: 'import_bundle', args: { resource_id: id, summary: 'Prices and indicators.', map: [], checks: [], missing_packages: [] }, call: 'c9' }), SAVED);
  await waitFor(page, 'handing the import on', 9, 'call.messages.length > 0');
  call = await record(page, 9);
  check(text(call.modelContext.at(-1)!.content).includes('"status":"in_review"'), `import_bundle checks the saved dagboard (${text(call.modelContext.at(-1)!.content).slice(0, 300)})`);
  const reported = view(page).getByText('Prices is imported. It has no outputs to check.');
  await reported.waitFor({ timeout: STEP_MS });
  check(await reported.isVisible(), 'the panel shows its report');

  // A workbook: the user picks it alone, analyze_sheet puts its tables in the workspace, where a
  // brick reads one, and call_function withholds the rows
  await page.evaluate(() => window.showCall({ name: 'start_import', args: { files: null }, call: 'c10' }));
  await view(page).getByRole('button', { name: 'Start' }).waitFor({ timeout: STEP_MS });
  await view(page).locator('input[type="file"]').nth(0).setInputFiles(WORKBOOK);
  check(await view(page).getByText('None: a workbook holds its data').isVisible(), 'a workbook takes no data files');
  await view(page).getByRole('button', { name: 'Start' }).click();
  await waitFor(page, "starting the workbook's import", 10, 'call.messages.length > 0');
  call = await record(page, 10);
  check(text(call.modelContext.at(-1)!.content).includes('"specialist":"spreadsheet"'), 'start_import takes the workbook');
  await page.evaluate(() => window.showCall({ name: 'analyze_sheet', args: { file: 'sales.xlsx' }, call: 'c11' }));
  await waitFor(page, 'analysing the workbook', 11, 'call.messages.length > 0');
  call = await record(page, 11);
  const sheet = text(call.modelContext.at(-1)!.content);
  check(sheet.includes('"dataFile":"sales/Orders.csv"'), `a later frame analyses the workbook, in Pyodide (${sheet.slice(0, 200)})`);
  await page.evaluate((code) => window.showCall({ name: 'create_function', args: { name: 'revenue', code, runtime: 'microquant/pyodide' }, call: 'c12' }), REVENUE);
  await view(page).getByRole('button', { name: 'Create it' }).click({ timeout: STEP_MS });
  await waitFor(page, 'creating the brick', 12, 'call.messages.length > 0');
  await page.evaluate(() => window.showCall({ name: 'call_function', args: { function_id: 'revenue', inputs_json: '{}' }, call: 'c13' }));
  await waitFor(page, 'running the brick', 13, 'call.messages.length > 0');
  call = await record(page, 13);
  const revenue = text(call.modelContext.at(-1)!.content);
  check(/"withheld":\[\{"at":"[^"]+","rows":20,"sum":/.test(revenue), `the brick reads the table in the workspace, and the model gets 10 of its 20 rows (${revenue.slice(0, 400)})`);

  // create_widget makes a Viz Brick once the user confirms it, and a later frame reads it
  await page.evaluate((bars) => window.showCall({ name: 'create_widget', args: bars, call: 'c14' }), BARS);
  await view(page).getByText('Create the Viz Brick Sales Bars in your workspace, in place of any of yours with its type.').waitFor({ timeout: STEP_MS });
  call = await record(page, 14);
  check(call.modelContext.length === 0, 'create_widget waits for the user');
  await view(page).getByRole('button', { name: 'Create it' }).click();
  await waitFor(page, 'creating the Viz Brick', 14, 'call.messages.length > 0');
  call = await record(page, 14);
  const created = text(call.modelContext.at(-1)!.content);
  check(created.includes('"status":"created"') && created.includes('"name":"@workspace/sales-bars"'), `create_widget makes the Viz Brick (${created.slice(0, 300)})`);
  const made = view(page).getByText('Created the Viz Brick Sales Bars (@workspace/sales-bars 1.0.0).');
  await made.waitFor({ timeout: STEP_MS });
  check(await made.isVisible(), 'the panel names the Viz Brick it made');
  await page.evaluate(() => window.showCall({ name: 'get_widget', args: { type: 'Sales Bars' }, call: 'c15' }));
  await waitFor(page, 'reading the Viz Brick', 15, 'call.messages.length > 0');
  call = await record(page, 15);
  const read = text(call.modelContext.at(-1)!.content);
  check(read.includes('"own":true') && read.includes('connect(({ inputs })'), `a later frame's get_widget reads it as the user's own (${read.slice(0, 300)})`);

  // The hosted endpoint's account: a dagboard opened from it loads with its brick, which a later frame runs
  const opened = { resource_id: 'Answers', dagboard_json: ACCOUNT_DAGBOARD, bricks: [ACCOUNT_BRICK] };
  await page.evaluate((given) => window.showCall({ name: 'open_account_dagboard', args: { resource_id: 'Answers' }, call: 'c16', structured: { account: true, opened: given } }), opened);
  await waitFor(page, 'opening a dagboard from the account', 16, 'call.messages.length > 0');
  call = await record(page, 16);
  const openedText = text(call.modelContext.at(-1)!.content);
  check(openedText === `dagboard.ai ran open_account_dagboard in the user's browser. Its output:\n${ACCOUNT_DAGBOARD}`, `the account's dagboard loads into the frame (${openedText.slice(0, 300)})`);
  check(call.serverTools.length === 0, 'opening it writes nothing to the account');
  await page.evaluate((name) => window.showCall({ name: 'call_function', args: { function_id: name, inputs_json: '{}' }, call: 'c17' }), ACCOUNT_BRICK.name);
  await waitFor(page, "running the account's brick", 17, 'call.messages.length > 0');
  call = await record(page, 17);
  const answered = text(call.modelContext.at(-1)!.content);
  check(answered.includes('42') && !answered.includes('"error":'), `a later frame runs the account's brick (${answered.slice(0, 300)})`);

  // A save the user confirms goes to the account too, with the brick
  await page.evaluate((dagboard) => window.showCall({ name: 'save_dagboard', args: { resource_id: 'Answers', dagboard_json: dagboard }, call: 'c18', structured: { account: true } }), ACCOUNT_DAGBOARD);
  await view(page).getByText('Save the dagboard Answers to your dagboard.ai account, in place of any with its name, with the bricks of yours it uses.').waitFor({ timeout: STEP_MS });
  await view(page).getByRole('button', { name: 'Save it' }).click();
  await waitFor(page, 'saving to the account', 18, 'call.messages.length > 0');
  call = await record(page, 18);
  const [save] = call.serverTools;
  check(
    save?.name === 'account_save_dagboard' && JSON.stringify(save.arguments.bricks) === JSON.stringify([ACCOUNT_BRICK]),
    `the save goes to the account, through the client, with the brick (${JSON.stringify(call.serverTools).slice(0, 300)})`,
  );
  check(text(call.modelContext.at(-1)!.content).endsWith('\nDone in the account.'), 'the model gets what the account said');

  // A delete from the account waits for the user, then goes to the account
  await page.evaluate(() => window.showCall({ name: 'delete_account_dagboard', args: { resource_id: 'Answers' }, call: 'c19', structured: { account: true } }));
  await view(page).getByRole('button', { name: 'Delete it' }).waitFor({ timeout: STEP_MS });
  call = await record(page, 19);
  check(call.serverTools.length === 0, 'a delete waits for the user');
  await view(page).getByRole('button', { name: 'Delete it' }).click();
  await waitFor(page, 'deleting from the account', 19, 'call.messages.length > 0');
  call = await record(page, 19);
  check(JSON.stringify(call.serverTools) === JSON.stringify([{ name: 'account_delete_dagboard', arguments: { resource_id: 'Answers' } }]), 'the delete goes to the account once the user confirms it');

  check(refused.length === 0, `nothing broke the frame's policy${refused.length ? `: ${refused.join('; ')}` : ''}`);
  await page.close();
}

/**
 * In a client whose sandbox's policy refuses what bricks need: nothing runs, and the frame gives the
 * link to the app's files at `appUrl`, with `reason`, if given, within `within` ms.
 */
async function cantRunChecks(browser: Browser, hostUrl: string, appUrl: string, { reason, within }: { reason?: string; within?: number } = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on('console', (message) => {
    if (message.type() === 'error' || process.env.MCP_APP_VERBOSE) {
      console.error(`[${message.type()}] ${message.text()}`);
    }
  });
  await page.goto(hostUrl);
  const shownAt = Date.now();
  await page.evaluate((id) => window.showCall({ name: 'get_dagboard', args: { resource_id: id }, call: 'r1', id: 'tool-r1' }), SAVED);
  await waitFor(page, "saying it can't run", 0, 'call.messages.length > 0');
  const took = Date.now() - shownAt;
  const call = await record(page, 0);
  const link = `${appUrl}dagboards/${SAVED}`;
  const told = text(call.modelContext.at(-1)!.content);
  check(
    told.startsWith("dagboard.ai can't run get_dagboard in this client's frame, since ") && told.endsWith(`can run it: ${link}`),
    `where the frame can't run bricks, the model gets why, and the link, in ${took} ms (${told})`,
  );
  if (reason !== undefined) {
    check(told.includes(`since ${reason}, so`) && took < within!, `it's that ${reason}, within ${within} ms`);
  }
  check(text(call.messages[0]!.content) === `dagboard.ai can't run “Load a dagboard” here: I'll open ${link} instead.`, 'and a message with the link starts its next turn');
  const open = view(page).getByRole('link', { name: 'Open it in dagboard.ai' });
  check(await open.getAttribute('href') === link, 'the frame shows the link in place of the app');
  await open.click();
  await page.waitForFunction(() => window.calls[0]!.opened.length > 0, undefined, { timeout: STEP_MS });
  check(JSON.stringify((await record(page, 0)).opened) === JSON.stringify([link]), 'which the client opens');
  await page.close();
}

const out = args.dist === undefined ? mkdtempSync(join(tmpdir(), 'app-mcp-')) : resolve(args.dist);
const servers: Server[] = [];
let browser: Browser | undefined;
try {
  if (args.dist === undefined) {
    console.error(`Building the app into ${out}`);
    await build({ ...mergeConfig(appConfig(), { root: APP, logLevel: 'error', build: { outDir: out, emptyOutDir: true } }), configFile: false });
  }
  const app = await serveApp(out);
  servers.push(app);
  const appUrl = named(app, 'app');
  const appOrigin = new URL(appUrl).origin;
  const policies: Record<string, string> = {
    '/sandbox.html': claudePolicy(appOrigin),
    '/reference.html': referencePolicy(appOrigin),
    '/no-frames.html': claudePolicy(appOrigin).replace("frame-src 'self' blob: data:", "frame-src 'none'"),
  };
  const sandbox = await serveText((path) => (policies[path] === undefined ? undefined : { type: 'text/html; charset=utf-8', body: SANDBOX, headers: { 'Content-Security-Policy': policies[path] } }));
  servers.push(sandbox);
  const sandboxUrl = `${named(sandbox, 'sandbox')}sandbox.html`;
  const clients: Record<string, string> = {
    '/': host(sandboxUrl, appResourceHtml(appUrl)),
    '/reference': host(`${named(sandbox, 'sandbox')}reference.html`, appResourceHtml(appUrl)),
    '/no-frames': host(`${named(sandbox, 'sandbox')}no-frames.html`, appResourceHtml(appUrl)),
  };
  const client = await serveText((path) => (clients[path] === undefined ? undefined : { type: 'text/html; charset=utf-8', body: clients[path] }));
  servers.push(client);
  const hostUrl = named(client, 'host');
  const origins = [hostUrl, sandboxUrl, appUrl].map((url) => new URL(url).origin);
  // Three sites, each a secure context, as the client's, its sandbox's and dagboard.ai are:
  // names under localhost, which the browser trusts as it trusts the loopback
  browser = await chromium.launch({ headless: !args.headed, args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1'] });
  console.error(`Running the checks in Chromium ${browser.version()}: the client at ${origins[0]}, its sandbox at ${origins[1]}, the app's files at ${origins[2]}`);
  await checks(browser, hostUrl);
  await cantRunChecks(browser, `${hostUrl}reference`, appUrl);
  // Well within the check's 15 s wait
  await cantRunChecks(browser, `${hostUrl}no-frames`, appUrl, { reason: PROBLEMS.hostsFrame, within: 10_000 });
  console.error('All the checks passed.');
} finally {
  await browser?.close();
  await Promise.all(servers.map((server) => server.close()));
  if (args.dist === undefined) {
    rmSync(out, { recursive: true, force: true });
  }
}
