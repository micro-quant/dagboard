// What the release build prints once a release is built: its sizes by part, its budgets, what the
// artifact scan read and the page's CSP for the host. It uploads the release's source maps to
// Sentry where sentry-cli's variables are set, and says where they are where they aren't.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReleaseBuild } from '../release.ts';
import { namesRead, termsRead } from '../../vite/artifact-scan.ts';
import { pagePolicy } from '../../vite/headers.ts';
import { PYODIDE_PATH } from '../../vite/pyodide-assets.ts';
import { WEBR_PATH } from '../../vite/webr-assets.ts';
import { run } from './app.ts';
import { appPage, BUDGETS, budgetSizes, FIRST_LOAD_JAVASCRIPT, firstLoadJavaScript, sizes } from './sizes.ts';

/** sentry-cli, at this version, which npx runs only to upload a release's source maps. */
export const SENTRY_CLI = '@sentry/cli@3.8.0';

/** npx's arguments that upload `maps`, a release's source maps, to Sentry for `build`, where SENTRY_ORG and SENTRY_PROJECT say. */
export const sourceMapsUpload = (maps: string, build: string): string[] => ['--yes', SENTRY_CLI, 'sourcemaps', 'upload', '--release', build, maps];

/** What a person must set for the release build to upload its source maps, sentry-cli's own variables. */
const UPLOAD_VARIABLES = ['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT'];

const mib = (bytes: number) => `${(bytes / 2 ** 20).toFixed(2)} MiB`;

/** Prints the release `built` into `out` at Brotli's `quality`, and uploads its source maps where it can. */
export function report(built: ReleaseBuild, out: string, quality: number) {
  const { app, pyodideInstall: start, pyodideLater: later, pyodideLazy: lazy, pyodideCdn: cdn, webr: r, pyodideEarlier: earlier } = sizes(built);
  const budgets = budgetSizes(built, readFileSync(join(out, appPage(out)), 'utf8'));
  const line = (name: string, part: typeof app) => `${name.padEnd(30)} ${String(part.files).padStart(5)} files ${mib(part.bytes).padStart(11)} ${mib(part.sent).padStart(11)}`;
  console.log(`${''.padEnd(42)} ${'stored'.padStart(11)} ${'with br'.padStart(11)}`);
  console.log(line('The app', app));
  console.log(line(`${built.pyodidePath}, to start`, start));
  console.log(line(`${built.pyodidePath}, later`, later));
  console.log(line(`${built.pyodidePath}, on first import`, lazy));
  console.log(line(`${built.webrPath ?? WEBR_PATH}, on the first R brick`, r));
  const earlierNames = [...new Set([...Object.keys(built.earlierReleases), ...Object.keys(built.earlierWebRReleases)])].sort();
  console.log(line(`${PYODIDE_PATH}, ${WEBR_PATH}, ${earlierNames.length === 0 ? 'no earlier release' : earlierNames.join(', ')}`, earlier));
  if (built.pyodideCdn !== undefined) {
    console.log(`${line(`Pyodide's own, from ${new URL(built.pyodideCdn.url).host}`, cdn)}, not from the app's host`);
  }
  console.log(`The initial JavaScript is ${(budgets.initialJavaScript.sent / 1e6).toFixed(2)} MB, of its budget's ${BUDGETS.initialJavaScript / 1e6} MB.`);
  const firstLoad = quality === 11 ? budgets.initialJavaScript : firstLoadJavaScript(out);
  console.log(`At quality 11, that's ${(firstLoad.sent / 2 ** 10).toFixed(1)} KiB, of the first load's ${FIRST_LOAD_JAVASCRIPT / 2 ** 10} KiB.`);
  console.log(`Python's first visit downloads ${mib(budgets.pythonFirstVisit.sent)}, of its budget's ${mib(BUDGETS.pythonFirstVisit)}: the app's page, the initial JavaScript and CSS, the workers and what Pyodide needs to start.`);
  console.log(`The install set, which the release needs to work offline, is ${mib(budgets.installSet.sent)}, of its ${mib(BUDGETS.installSet)}.`);
  console.log(`${termsRead(built.scan.terms)} ${namesRead(built.scan.names)} It found nothing in the release's ${built.scan.files} files, or inside its zips and wheels.`);
  console.log(`The page's CSP, for the host: ${pagePolicy(undefined, built.reports, built.pyodideCdn, built.account)}`);
  if (built.sourceMaps !== undefined) {
    const missing = UPLOAD_VARIABLES.filter((name) => !process.env[name]);
    if (missing.length === 0) {
      run('npx', sourceMapsUpload(built.sourceMaps, built.release.build));
      console.log(`Uploaded the source maps in ${built.sourceMaps} to Sentry, for release ${built.release.build}. Don't upload them to the host.`);
    } else {
      console.log(`The source maps are in ${built.sourceMaps}, not uploaded, since ${missing.join(', ')} isn't set. Don't upload them to the host.`);
    }
  }
  console.log(`${out}: release ${built.release.build}, schema ${built.release.schema}, ${built.release.id}, Python environment ${built.environmentRelease ?? 'with no name'}`);
}
