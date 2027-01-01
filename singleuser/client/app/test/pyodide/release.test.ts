// The app's real release build, with the Pyodide host's assets that the root's
// npm run test:pyodide builds first: their folder, pyodide/<h>/, which holds no library;
// release.json's install set, which is the app's files, licenses.txt among them, what a worker
// starts with and ta's wheel, and the managed environment's environment.json, but not the
// allow-list's packages, which wait for their first import; every licence allowed, and no
// library's dataset, since the app's libraries come from the default sources' repos; the
// build in About, and Pyodide's folder in the monoserver's worker and the page's entry, which
// prestarts and relays the hosts' frame its files; nothing the artifact scan looks for, inside the
// wheels and the standard library too; and the three budgets with Brotli:
// the initial JavaScript, a first visit to Python ready, and the install set's cap. It prints
// the sizes. Brotli runs at quality 5, for speed, and compresses less than the release's 11. The
// webR host's assets, which npm run test:pyodide builds too, are in webr/<h>/, and every one of
// them is lazy, as is the webR host's worker script, so they count in no budget.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION } from '@microquant/monoserver/store';
import { listFiles } from '@microquant/release/build';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isSitePath } from '../../../../site/vite/pages.ts';
import {
  BUDGETS, budgetSizes, buildRelease, isWebR, PYODIDE_START, RELEASES_FILE, sizes, WEBR_RELEASES_FILE, WEBR_WORKER_SCRIPT, WORKER_SCRIPT, type ReleaseBuild,
} from '../../build/release.ts';
import { READ_BY_HAND } from '../../vite/allowed-licenses.ts';
import { namesRead, termsRead } from '../../vite/artifact-scan.ts';
import { DATA } from '../../vite/licenses.ts';
import { PYODIDE_ASSETS } from '../../vite/pyodide-assets.ts';
import { WEBR_ASSETS } from '../../vite/webr-assets.ts';

const BUILD = '0.1.0+000000000000';
const out = mkdtempSync(join(tmpdir(), 'app-release-'));
let built: ReleaseBuild;

beforeAll(async () => {
  // For production, as npm run build:release builds it: under Vitest's NODE_ENV, Vite builds for
  // test, with React's development build
  vi.stubEnv('NODE_ENV', 'production');
  built = await buildRelease({ assets: PYODIDE_ASSETS, webr: WEBR_ASSETS, out, build: BUILD, quality: 5 });
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(out, { recursive: true, force: true });
});

const read = (path: string) => readFileSync(join(out, path), 'utf8');
const files = () => new Map(built.release.files.map((file) => [file.path, file]));

describe("the app's release build", () => {
  it("puts the host's assets in pyodide/<h>/, which hold no library, and installs what a worker starts with, but not scipy", async () => {
    const p = built.pyodidePath;
    expect(p).toMatch(/^pyodide\/[0-9a-f]{16}\/$/);
    const pyodide = [...files().values()].filter((file) => file.path.startsWith(p));
    expect(pyodide.map((file) => file.path.slice(p.length))).toEqual(await listFiles(PYODIDE_ASSETS));
    const installed = pyodide.filter((file) => file.install).map((file) => file.path.slice(p.length));
    expect(installed).toEqual(expect.arrayContaining([...PYODIDE_START, 'environment.json']));
    expect(pyodide.map((file) => file.path.slice(p.length)).filter((file) => file.startsWith('libraries/') || file.startsWith('microquant_'))).toEqual([]);
    for (const wheel of ['pyodide_host', 'bridge_core', 'numpy', 'pandas', 'protobuf', 'ta']) {
      expect(installed.some((file) => file.startsWith(`${wheel}-`)), wheel).toBe(true);
    }
    for (const later of ['scipy', 'networkx', 'statsmodels', 'scikit_learn']) {
      expect(installed.some((file) => file.startsWith(`${later}-`)), later).toBe(false);
    }
    expect(pyodide.every((file) => file.immutable)).toBe(true);
  });

  it("leaves the managed environment's allow-list, and what only it needs, to a brick's first import", () => {
    const p = built.pyodidePath;
    const lazy = [...files().values()].filter((file) => file.lazy && !isWebR(file.path));
    expect(lazy.every((file) => !file.install && file.path.startsWith(p))).toBe(true);
    const names = lazy.map((file) => file.path.slice(p.length).split('-')[0]).sort();
    expect(names).toEqual([
      'cachetools', 'certifi', 'charset_normalizer', 'idna', 'joblib', 'networkx', 'packaging', 'patsy', 'pyarrow', 'pyodide_unix_timezones',
      'python_calamine', 'requests', 'scikit_learn', 'scipy', 'statsmodels', 'threadpoolctl', 'tzdata', 'urllib3',
    ]);
  });

  it("puts webR's assets in webr/<h>/, and leaves every one of them, with the webR host's worker script, to the first R brick", async () => {
    const r = built.webrPath!;
    expect(r).toMatch(/^webr\/[0-9a-f]{16}\/$/);
    const webr = [...files().values()].filter((file) => file.path.startsWith(r));
    expect(webr.map((file) => file.path.slice(r.length))).toEqual(await listFiles(WEBR_ASSETS));
    expect(webr.every((file) => file.lazy && !file.install && file.immutable)).toBe(true);
    const worker = [...files().values()].filter((file) => WEBR_WORKER_SCRIPT.test(file.path));
    expect(worker).toEqual([expect.objectContaining({ lazy: true, install: false })]);
    // Only the R pool, and the window's frame for the webR hosts, name the folder
    const scripts = readdirSync(join(out, 'assets')).filter((file) => file.endsWith('.js') && read(`assets/${file}`).includes(r));
    expect(scripts.length).toBeGreaterThan(0);
    expect(read('licenses.txt')).toContain('\nR\n');
  });

  it("installs every one of the app's files, with only Vite's hashed names immutable", () => {
    const app = [...files().values()].filter((file) => !file.path.startsWith('pyodide/') && !isWebR(file.path));
    expect(app.every((file) => file.install)).toBe(true);
    expect(app.filter((file) => file.immutable).map((file) => file.path)).toEqual(app.filter((file) => file.path.startsWith('assets/')).map((file) => file.path));
    // The app's page is app.html, since the root's index.html is the site's landing page, which the host serves
    expect(app.map((file) => file.path)).toEqual(expect.arrayContaining(['app.html', 'licenses.txt', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']));
    expect(files().has('index.html')).toBe(false);
    expect(files().has('sw.js')).toBe(false);
  });

  it("names the build in About, and the monoserver's worker starts Pyodide from pyodide/<h>/, as the page's prestart does, whose files the window relays to the hosts' frame", () => {
    const scripts = readdirSync(join(out, 'assets')).filter((file) => file.endsWith('.js'));
    const pyodide = scripts.filter((file) => read(`assets/${file}`).includes(built.pyodidePath)).sort();
    expect(pyodide.filter((file) => /^monoserver\.worker-.*\.js$/.test(file))).toHaveLength(1);
    // The prestart is in what the page's entry and the MCP app's load at once, since both import src/workers.ts: in a
    // chunk they share, or in each, where Rolldown inlines the path where it's used
    const holdsPath = (code: string, folder: string) => code.includes(built.pyodidePath) || pyodide.some((file) => code.includes(`"${folder}${file}"`));
    // The page's entry is the script the app's page, app.html, loads, since other chunks are named index-… too, such as the docs' own index page
    const page = /<script type="module" crossorigin src="\/assets\/(index-[\w-]+\.js)">/.exec(read('app.html'))![1]!;
    expect(holdsPath(read(`assets/${page}`), './')).toBe(true);
    expect(holdsPath(read('mcp-app/app.js'), '../assets/')).toBe(true);
    expect(scripts.some((file) => !file.startsWith('monoserver.worker-') && read(`assets/${file}`).includes(BUILD))).toBe(true);
    expect(built.release).toMatchObject({ build: BUILD, schema: SCHEMA_VERSION });
  });

  it("ships only allowed licences, with the wheels' read by hand at the lock's versions, and credits each public dataset of its own wheels", () => {
    // The licences plugin fails the build on any other, so this says what it read
    const lock = JSON.parse(read(`${built.pyodidePath}pyodide-lock.json`)) as { packages: Record<string, { name: string; version: string }> };
    const versions = new Map(Object.values(lock.packages).map(({ name, version }) => [name, version]));
    for (const { name, version } of READ_BY_HAND) expect(versions.get(name), name).toBe(version);
    const licenses = read('licenses.txt');
    const data = licenses.slice(licenses.indexOf('\nData\n'));
    expect(DATA.filter((file) => data.includes(`\n${file.file}\n`)).map(({ file }) => file)).toEqual(
      DATA.filter((file) => 'source' in file).map(({ file }) => file),
    );
  });

  it('holds nothing the artifact scan looks for, in any file or inside its zips and wheels', async () => {
    // buildRelease fails on a hit, so this says what was scanned
    // sw.js, release.json, the environment releases' names, Pyodide's and webR's, and the site's pages and
    // files, which it doesn't list
    const site = (await listFiles(out)).filter((file) => !file.endsWith('.br') && isSitePath(`/${file}`));
    expect(site.length).toBeGreaterThan(0);
    expect(Object.values(JSON.parse(read(RELEASES_FILE)) as Record<string, string>)).toEqual([built.pyodidePath]);
    expect(Object.values(JSON.parse(read(WEBR_RELEASES_FILE)) as Record<string, string>)).toEqual([built.webrPath]);
    expect(built.scan.files).toBe(built.release.files.length + 4 + site.length);
    console.log(termsRead(built.scan.terms), namesRead(built.scan.names));
  });

  it("keeps within the budgets: the initial JavaScript, a first visit to Python, and the install set's cap", () => {
    const budgets = budgetSizes(built, read('app.html'));
    const sent = Object.fromEntries(Object.entries(budgets).map(([name, { sent }]) => [name, sent]));
    console.log(JSON.stringify({ ...sent, ...sizes(built) }, null, 1));
    expect(budgets.initialJavaScript.files.length).toBeGreaterThan(0);
    // Python's first visit: the page, its scripts and styles, both workers and what a worker starts with
    const python = budgets.pythonFirstVisit.files;
    expect(python.filter((file) => WORKER_SCRIPT.test(file))).toEqual([expect.stringMatching(/^assets\/monoserver\.worker-/), expect.stringMatching(/^assets\/pyodide\.worker-/)]);
    expect(python.filter((file) => file.endsWith('.css')).length).toBeGreaterThan(0);
    expect(python.filter((file) => file.startsWith(built.pyodidePath))).toEqual(built.release.files.filter((file) => file.install && file.path.startsWith(built.pyodidePath)).map((file) => file.path));
    for (const name of Object.keys(BUDGETS) as (keyof typeof BUDGETS)[]) {
      expect(budgets[name].sent, name).toBeLessThan(BUDGETS[name]);
    }
  });
});
