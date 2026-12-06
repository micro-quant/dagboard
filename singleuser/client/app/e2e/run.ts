// npm run e2e --workspace @microquant/app [-- --project chromium|firefox|webkit] [--budgets] [--smoke]:
// Playwright's runner on playwright.config.ts, with its other arguments. --budgets makes the timings
// and the new visitor's path fail in Chromium and WebKit when they're over budget (failsOverBudget in
// fixtures.ts). --smoke runs only the smoke set (SMOKE in playwright.config.ts), in Chromium unless a
// --project says otherwise, as npm run e2e:smoke does. It fetches the libraries' pinned releases
// first: the specs read the samples as Playwright loads them, before its global setup runs.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fetchLibraries from '@microquant/pyodide-host/fetch-libraries';

const args = process.argv.slice(2);
const smoke = args.includes('--smoke');
const passed = args.filter((arg) => arg !== '--budgets' && arg !== '--smoke');
if (smoke && !passed.some((arg) => arg === '--project' || arg.startsWith('--project='))) {
  passed.push('--project', 'chromium');
}
await fetchLibraries();
const run = spawnSync(
  process.execPath,
  [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--config', fileURLToPath(new URL('playwright.config.ts', import.meta.url)), ...passed],
  { stdio: 'inherit', env: { ...process.env, E2E_BUDGETS: args.includes('--budgets') ? '1' : '', E2E_SMOKE: smoke ? '1' : '' } },
);
process.exit(run.status ?? 1);
