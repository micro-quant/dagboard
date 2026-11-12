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
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appResourceHtml } from '@microquant/contracts/mcp-app';
import { chromium, type Browser } from 'playwright';
import { build, mergeConfig } from 'vite';
import { PROBLEMS } from '../src/mcp-app/support.ts';
import { appConfig } from '../vite.config.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import { cantRunChecks, checks } from './mcp-app/checks.ts';
import { claudePolicy, host, named, referencePolicy, SANDBOX, serveText } from './mcp-app/client.ts';
import { APP } from './mcp-app/fixtures.ts';
import { args } from './mcp-app/options.ts';
import { serveApp, type Server } from './serve.ts';

if (!readdirSync(PYODIDE_ASSETS, { withFileTypes: true }).some((entry) => entry.name === 'pyodide-lock.json')) {
  throw new Error(`${PYODIDE_ASSETS} has no Pyodide assets: run npm run build:assets --workspace @microquant/pyodide-host`);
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
