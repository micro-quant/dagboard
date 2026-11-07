// The release build, over a fixture app and a stub of the Pyodide host's assets: the
// assets in pyodide/<h>/, named by their hash, with the defines that point the worker there and
// name the build; release.json, with what's immutable and what's installed; sw.js; the web
// manifest, from the base; licenses.txt and the samples' bundles, which name the build; the .br
// files; the artifact scan, which fails on a term inside a wheel; and what each size
// budget counts. The app's own config has none of them but licenses.txt, the samples and
// the two frames, the outside widgets' and the Pyodide hosts'. A release that sends error reports
// keeps its hidden source maps beside it, never in it, and sentry-cli's upload names its build.
// A stub of the webR host's assets goes in webr/<h>/, every file lazy, and licenses.txt names
// webR, R and R's recommended packages; without them, the release has none. The
// fixture's releases leave out the dagboard.ai site's pages, but one, which holds them in their
// folders, the gallery's in samples/ beside the samples' files, out of release.json's files and
// named as the host's own pages. With --previous, the release keeps the earlier environment
// releases' folders beside its own, lazy and out of the budgets, and names each release's folder,
// for webR's assets too, which are part of the same release. With the default sources, the release
// holds their archives, and the wheels and libraries' files of the libraries they hold are lazy.
// The real build is test/pyodide/release.test.ts's.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { readBundle } from '@microquant/monoserver/bundles';
import { SCHEMA_VERSION } from '@microquant/monoserver/store';
import { HOST_PACKAGE } from '@microquant/pyodide-host';
import { LIBRARY_RELEASE, releasedLibraries } from '@microquant/pyodide-host/library';
import { parseRelease } from '@microquant/release';
import { SAMPLES } from '@microquant/samples';
import { libraryBricks } from '@microquant/samples/bricks';
import { bundleName, previewName, readDagboard } from '@microquant/samples/pack';
import { hashFolder, listFiles, releaseId, serviceWorkerScript } from '@microquant/release/build';
import { PACKAGES_FOLDER, packageLicenseFile, R_PACKAGE_FILES } from '@microquant/webr-host/plan';
import { strToU8, zipSync } from 'fflate';
import { build, mergeConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSitePath } from '../../../site/vite/pages.ts';
import {
  APP, budgetSizes, buildRelease, defaultBuild, earlierReleases, earlierWebRReleases, initialFiles, lockFiles, pyodidePath, RELEASES_FILE, SENTRY_CLI, sizes,
  sourceMapsUpload, WEBR_RELEASES_FILE, type ReleaseBuildOptions,
} from '../build/release.ts';
import { appConfig } from '../vite.config.ts';
import { defaultSourcesLibraries, readDefaultSources, treeLibraries } from '../vite/default-sources.ts';
import { webManifest } from '../vite/web-manifest.ts';

const BUILD = '0.1.0+0123456789ab';
// samples/, which the app's build writes, with the samples' pictures
const SAMPLE_FILES = ['samples/index.json', ...SAMPLES.flatMap((sample) => [`samples/${bundleName(sample)}`, `samples/${previewName(sample)}`])];
// Compressible, so each file gets a .br
const body = (name: string) => `${name} `.repeat(400);
const LOCK = {
  info: { python: '3.14.2' },
  packages: {
    'pyodide-host': { name: 'pyodide-host', version: '0.1.0', file_name: 'pyodide_host-0.1.0-py3-none-any.whl', depends: ['bridge-core'] },
    'bridge-core': { name: 'bridge-core', version: '0.1.0', file_name: 'bridge_core-0.1.0-py3-none-any.whl', depends: ['numpy'] },
    numpy: { name: 'numpy', version: '2.4.6', file_name: 'numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl', depends: [] },
    // The libraries' wheels and their sdists', which the build makes
    'microquant-brickutils': { name: 'microquant-brickutils', version: '0.1.0', file_name: 'microquant_brickutils-0.1.0-py3-none-any.whl', depends: ['numpy'] },
    'microquant-examples': { name: 'microquant-examples', version: '0.1.0', file_name: 'microquant_examples-0.1.0-py3-none-any.whl', depends: ['numpy'] },
    ta: { name: 'ta', version: '0.11.0', file_name: 'ta-0.11.0-py3-none-any.whl', depends: ['numpy'] },
    // The allow-list's packages, left to a brick's first import
    statsmodels: { name: 'statsmodels', version: '0.14.6', file_name: 'statsmodels-0.14.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl', depends: ['scipy'] },
    scipy: { name: 'scipy', version: '1.18.0', file_name: 'scipy-1.18.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl', depends: ['numpy'] },
  },
};
// The libraries' files, which describe the library bricks the samples name, as the app's build
// checks, and every library a default source holds, at the libraries' version, as a build with
// APP_DEFAULT_SOURCES=on copies them into the default sources' archives
const LIBRARIES: Record<string, { name: string; version: string; bricks: { path: string; info: object }[] }> = {};
const libraryOf = (name: string) => (LIBRARIES[name] ??= { name, version: releasedLibraries()[0]!.version, bricks: [] });
for (const brick of SAMPLES.flatMap((sample) => libraryBricks(readDagboard(sample)))) {
  const [, name, path] = /^_root\.lib\/([^/]+)\/(.+)$/.exec(brick)!;
  libraryOf(name!).bricks.push({ path: path!, info: {} });
}
for (const entry of readDefaultSources().sources) {
  if ('tree' in entry) {
    treeLibraries(LIBRARY_RELEASE.root, entry.tree).libraries.forEach(libraryOf);
  }
}
const LIBRARY_FILES = ['libraries/index.json', ...Object.keys(LIBRARIES).map((name) => `libraries/${name}.json`)];
// A wheel, with the METADATA that licenses.txt reads, and `files` in place of its own
const wheel = (name: string, files: Record<string, Uint8Array> = {}) =>
  zipSync({ [`${name}-1.0.dist-info/METADATA`]: strToU8(`Name: ${name}\nLicense-Expression: MIT\n`), [`${name}/__init__.py`]: strToU8(body(name)), ...files });

let root: string;
let app: string;
let assets: string;
let out: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-build-'));
  app = join(root, 'app');
  assets = join(root, 'assets');
  out = join(root, 'out');
  write('app/index.html', '<!doctype html><html><head><title>app</title></head><body><script type="module" src="./main.js"></script></body></html>');
  write('app/main.js', 'import "./main.css";\nnew Worker(new URL("./monoserver.worker.js", import.meta.url), { type: "module" });\nconsole.log(__APP_VERSION__, __RELEASE__, __PYODIDE_CDN__);\n');
  write('app/main.css', `body { margin: 0; }\n${body('/* style */')}\n`);
  write('app/monoserver.worker.js', 'console.log(`${import.meta.env.BASE_URL}${__PYODIDE_PATH__}`);\n');
  write('app/public/favicon.ico', body('icon'));
  for (const file of ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip']) {
    write(`assets/${file}`, body(file));
  }
  write('assets/libraries/index.json', JSON.stringify(Object.keys(LIBRARIES)));
  for (const library of Object.values(LIBRARIES)) {
    write(`assets/libraries/${library.name}.json`, JSON.stringify(library));
  }
  for (const { name, file_name } of Object.values(LOCK.packages)) {
    write(`assets/${file_name}`, wheel(name));
  }
  write('assets/pyodide-lock.json', JSON.stringify(LOCK));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, contents: string | Uint8Array) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

const read = (path: string) => readFileSync(join(out, path), 'utf8');
// With no webR assets, but where a test gives them
const release = (options: Partial<ReleaseBuildOptions> = {}) =>
  buildRelease({ assets, webr: join(root, 'no-webr'), out, build: BUILD, quality: 1, root: app, site: false, ...options });
// The built JavaScript, all of it
const scripts = () => readdirSync(join(out, 'assets')).filter((file) => file.endsWith('.js')).map((file) => read(`assets/${file}`)).join('\n');

// A stub of the webR host's assets in webr/, of environment release `release`, or of none
function writeWebR(release?: string) {
  write('webr/webr.json', JSON.stringify({ ...(release !== undefined && { release }), webr: '0.6.0', r: '4.6.0', packages: [], files: {} }));
  write('webr/R.wasm', body(`R.wasm of ${release ?? 'no release'}`));
  write('webr/LICENSE.md', "webR's licence");
  write('webr/R-COPYING', "R's licence");
  write('webr/R-LGPL-2.1', "R's lesser licence");
  // R's recommended packages, which a brick's first library() mounts, with their licences
  for (const pkg of R_PACKAGE_FILES) {
    write(`webr/${PACKAGES_FOLDER}${pkg.file}`, body(pkg.file));
    write(`webr/${packageLicenseFile(pkg)}`, `${pkg.name}'s licence`);
  }
}

describe('the release build', () => {
  it("puts webR's assets and R's packages in webr/<h>/, each file lazy, and names them in licenses.txt", async () => {
    writeWebR();
    const built = await release({ webr: join(root, 'webr') });
    const h = releaseId(await hashFolder(join(root, 'webr'))).slice(0, 16);
    expect(built.webrPath).toBe(`webr/${h}/`);
    const webr = built.release.files.filter((file) => file.path.startsWith('webr/'));
    expect(webr.map((file) => file.path).sort()).toEqual([
      'LICENSE.md', 'R-COPYING', 'R-LGPL-2.1', 'R.wasm',
      ...R_PACKAGE_FILES.flatMap((pkg) => [`${PACKAGES_FOLDER}${pkg.file}`, packageLicenseFile(pkg)]),
      'webr.json',
    ].map((file) => `webr/${h}/${file}`).filter((path, at, paths) => paths.indexOf(path) === at).sort());
    // Every one lazy, so a page that runs no R brick fetches none of them
    expect(webr.every((file) => file.lazy && !file.install && file.immutable)).toBe(true);
    expect(sizes(built).webr.files).toBe(webr.length);
    const licenses = read('licenses.txt');
    expect(licenses).toContain('webR 0.6.0, which runs R in WebAssembly\nLicense: GPL-3.0-only AND MIT\nSource: https://github.com/r-wasm/webr/tree/v0.6.0');
    expect(licenses).toContain("R 4.6.0, with its base packages, as webR 0.6.0 builds it\nLicense: GPL-2.0-only OR GPL-3.0-only\nSource: https://cran.r-project.org/src/base/R-4/R-4.6.0.tar.gz");
    expect(licenses).toContain("R's licence");
    for (const pkg of R_PACKAGE_FILES) {
      expect(licenses).toContain(`${pkg.name} ${pkg.version}, an R package a brick loads with library(${pkg.name})`);
      expect(licenses).toContain(`License: ${pkg.license}\nSource: ${pkg.source}`);
    }

    // A webR that RUNTIMES doesn't name fails the build
    write('webr/webr.json', JSON.stringify({ webr: '0.7.0', r: '4.6.0', packages: [], files: {} }));
    await expect(release({ webr: join(root, 'webr') })).rejects.toThrow("webR 0.7.0: a runtime that RUNTIMES doesn't name by its version");
  });

  it('puts the assets in pyodide/<h>/, named by their files, and points the worker there', async () => {
    const built = await release();
    const h = releaseId(await hashFolder(assets)).slice(0, 16);
    expect(built.pyodidePath).toBe(`pyodide/${h}/`);
    expect(await pyodidePath(assets)).toBe(built.pyodidePath);
    expect(await hashFolder(join(out, built.pyodidePath), (path) => !path.endsWith('.br'))).toEqual(await hashFolder(assets));
    expect(existsSync(join(out, 'pyodide', 'pyodide-lock.json'))).toBe(false);
    expect(scripts()).toContain(`pyodide/${h}/`);
    expect(scripts()).toContain(BUILD);
    expect(scripts()).toContain(`schema:${SCHEMA_VERSION}`);

    write('assets/libraries/examples.json', 'changed');
    expect(await pyodidePath(assets)).not.toBe(built.pyodidePath);
  });

  it("writes release.json: hashed names immutable, and the app's files and what a worker starts with installed", async () => {
    const built = await release({ defaultSources: false });
    const listed = parseRelease(JSON.parse(read('release.json')));
    expect(listed).toEqual(built.release);
    expect(listed).toMatchObject({ build: BUILD, schema: SCHEMA_VERSION });
    const files = new Map(listed.files.map((file) => [file.path, file]));
    const p = built.pyodidePath;
    expect([...files.keys()].filter((path) => !path.startsWith('assets/')).sort()).toEqual([
      'favicon.ico', 'index.html', 'licenses.txt', 'handoff.html', 'manifest.webmanifest', 'pyodide-frame.html', 'widget-frame.html', ...SAMPLE_FILES,
      ...[...Object.values(LOCK.packages).map((pkg) => pkg.file_name), ...LIBRARY_FILES, 'pyodide-lock.json', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'].map((file) => `${p}${file}`),
    ].sort());
    expect([...files.values()].filter((file) => file.immutable).map((file) => file.path)).toEqual([...files.keys()].filter((path) => path.startsWith('assets/') || path.startsWith(p)));
    expect([...files.values()].filter((file) => !file.install).map((file) => file.path)).toEqual([`${p}${LOCK.packages.scipy.file_name}`, `${p}${LOCK.packages.statsmodels.file_name}`]);
    expect([...files.values()].filter((file) => file.lazy).map((file) => file.path)).toEqual([`${p}${LOCK.packages.scipy.file_name}`, `${p}${LOCK.packages.statsmodels.file_name}`]);
    expect([...files.keys()].some((path) => path.startsWith('assets/') && path.endsWith('.js'))).toBe(true);
    for (const sample of SAMPLES) {
      expect(readBundle(new Uint8Array(readFileSync(join(out, 'samples', bundleName(sample))))).build).toBe(BUILD);
    }
  });

  it("with the default sources, holds their archives, which aren't installed, and leaves their libraries' wheels and files lazy", async () => {
    const built = await release({ defaultSources: true });
    const p = built.pyodidePath;
    const files = new Map(built.release.files.map((file) => [file.path, file]));
    const archives = [...files.keys()].filter((path) => path.startsWith(readDefaultSources().archives.url));
    expect(archives.map((path) => path.replace(/-[0-9a-f]{12}\.zip$/, ''))).toEqual(readDefaultSources().sources.map(({ name }) => `default-sources/${name}`));
    const held = defaultSourcesLibraries();
    expect(held).toEqual(expect.arrayContaining(['brickutils', 'examples']));
    const archived = [
      `${p}${LOCK.packages['microquant-brickutils'].file_name}`, `${p}${LOCK.packages['microquant-examples'].file_name}`,
      ...held.map((name) => `${p}libraries/${name}.json`),
    ].sort();
    expect([...files.values()].filter((file) => !file.install).map((file) => file.path).sort()).toEqual([
      ...archives, ...archived, `${p}${LOCK.packages.scipy.file_name}`, `${p}${LOCK.packages.statsmodels.file_name}`,
    ].sort());
    expect([...files.values()].filter((file) => file.lazy).map((file) => file.path).sort()).toEqual([
      ...archived, `${p}${LOCK.packages.scipy.file_name}`, `${p}${LOCK.packages.statsmodels.file_name}`,
    ].sort());
    // What a worker still starts with, and the libraries no default source holds
    for (const file of [LOCK.packages.ta.file_name, LOCK.packages['bridge-core'].file_name, 'libraries/index.json', ...Object.keys(LIBRARIES).filter((name) => !held.includes(name)).map((name) => `libraries/${name}.json`)]) {
      expect(files.get(`${p}${file}`)?.install, file).toBe(true);
    }
  });

  it('adds sw.js, which release.json leaves out, the web manifest and the .br files', async () => {
    const built = await release();
    expect(read('sw.js')).toBe(serviceWorkerScript());
    expect(built.release.files.some((file) => file.path === 'sw.js')).toBe(false);
    expect(JSON.parse(read('manifest.webmanifest'))).toEqual(webManifest('/'));
    expect(webManifest('/')).toMatchObject({ name: 'dagboard.ai', start_url: '/', scope: '/', display: 'standalone' });
    expect(read('index.html')).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(read('index.html')).toContain('<link rel="apple-touch-icon" href="/icon-192.png">');
    // The browser's bar in each scheme of the system's, which the app then sets to the one it shows
    expect(read('index.html')).toContain('<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff">');
    expect(read('index.html')).toContain('<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1a2328">');
    expect(read('index.html')).not.toContain('<meta name="theme-color" content=');
    expect(JSON.parse(read('manifest.webmanifest'))).toMatchObject({ theme_color: '#ffffff', user_preferences: { color_scheme: { dark: { theme_color: '#1a2328', background_color: '#1a2328' } } } });
    for (const file of ['index.html', 'release.json', 'sw.js', `${built.pyodidePath}pyodide.asm.wasm`]) {
      expect(brotliDecompressSync(readFileSync(join(out, `${file}.br`))).toString()).toBe(read(file));
    }
    expect(built.compressed.find((file) => file.path === 'release.json')?.brotli).toBeGreaterThan(0);
  });

  it("scans every file, sw.js and release.json too, with ARTIFACT_SCAN_TERMS' terms and the list in ARTIFACT_SCAN_NAMES_FILE", async () => {
    vi.stubEnv('ARTIFACT_SCAN_TERMS', 'Initech, Acme');
    write('lists/enterprise-names.txt', '# The enterprise names\nmq.billing\nmq.shared.AdminService\n');
    vi.stubEnv('ARTIFACT_SCAN_NAMES_FILE', join(root, 'lists/enterprise-names.txt'));
    const built = await release();
    expect(built.scan).toEqual({ files: built.release.files.length + 2, terms: 2, names: 2 });
  });

  it("scans for no enterprise names without ARTIFACT_SCAN_NAMES_FILE, and fails when it names no list", async () => {
    vi.stubEnv('ARTIFACT_SCAN_NAMES_FILE', '');
    expect((await release()).scan.names).toBeUndefined();
    vi.stubEnv('ARTIFACT_SCAN_NAMES_FILE', join(root, 'lists/missing.txt'));
    await expect(release()).rejects.toThrow(/ARTIFACT_SCAN_NAMES_FILE is .*missing\.txt, and .* doesn't exist/);
  });

  it("holds the site's docs, legal pages and gallery, the gallery beside the app's samples/, which release.json leaves out and names as the host's own pages, and the scan reads", async () => {
    const built = await release({ site: true });
    const files = (await listFiles(out)).filter((file) => !file.endsWith('.br'));
    const site = files.filter((file) => isSitePath(`/${file}`));
    expect(site).toEqual(expect.arrayContaining(['docs/index.html', 'docs/bricks/index.html', 'legal/privacy/index.html', 'samples/index.html']));
    // The site's build, which runs after the app's, adds the gallery's page to samples/ and keeps the
    // app's files there: its index, each sample's bundle and picture, which release.json lists
    expect(files).toEqual(expect.arrayContaining(['samples/index.html', ...SAMPLE_FILES]));
    expect(built.release.files.map((file) => file.path)).toEqual(expect.arrayContaining(SAMPLE_FILES));
    expect(read('samples/index.html')).toContain('<li class="card"');
    expect(site.filter((file) => !file.endsWith('/index.html')).every((file) => file.startsWith('site/'))).toBe(true);
    expect(built.release.files.filter((file) => isSitePath(`/${file.path}`))).toEqual([]);
    expect(built.release.pages).toEqual(site.filter((file) => file.endsWith('/index.html')).map((file) => file.slice(0, -'index.html'.length)).sort());
    expect(built.release.pages).toEqual(expect.arrayContaining(['docs/', 'legal/privacy/', 'samples/']));
    expect(read('index.html')).toContain('<title>app</title>');
    expect(built.scan.files).toBe(built.release.files.length + 2 + site.length);
  });

  it('fails on what the artifact scan finds, inside a wheel too', async () => {
    const numpy = LOCK.packages.numpy.file_name;
    // With its METADATA, so the licences check passes it and the scan is what fails
    write(`assets/${numpy}`, wheel('numpy', { 'numpy/__init__.py': strToU8('SERVICE = "mq.ats.AtsService"') }));
    write('lists/enterprise-names.txt', 'mq.ats\n');
    vi.stubEnv('ARTIFACT_SCAN_NAMES_FILE', join(root, 'lists/enterprise-names.txt'));
    await expect(release()).rejects.toThrow(`${numpy}!numpy/__init__.py: a name from an enterprise proto file, mq.ats.AtsService: ...SERVICE = "mq.ats.AtsService"...`);
  });

  it("counts each budget's files with Brotli: the initial JavaScript, Python's first visit and the install set", async () => {
    const built = await release();
    const p = built.pyodidePath;
    const asset = (pattern: RegExp) => `assets/${readdirSync(join(out, 'assets')).find((file) => pattern.test(file))}`;
    const [entry, style, worker] = [asset(/^index-.*\.js$/), asset(/^index-.*\.css$/), asset(/^monoserver\.worker-.*\.js$/)];
    const budgets = budgetSizes(built, read('index.html'));
    expect(budgets.initialJavaScript.files).toEqual([entry]);
    expect(budgets.pythonFirstVisit.files).toEqual([
      'index.html', entry, style, worker,
      ...built.release.files.filter((file) => file.path.startsWith(p) && file.install).map((file) => file.path),
    ]);
    expect(budgets.pythonFirstVisit.files).not.toContain(`${p}${LOCK.packages.scipy.file_name}`);
    expect(budgets.installSet.files).toEqual(built.release.files.filter((file) => file.install).map((file) => file.path));
    const sent = new Map(built.compressed.map((file) => [file.path, file.brotli ?? file.size]));
    expect(budgets.initialJavaScript.sent).toBe(sent.get(entry));
    expect(budgets.installSet.sent).toBe(budgets.installSet.files.reduce((total, file) => total + sent.get(file)!, 0));
    expect(() => budgetSizes(built, '<script type="module" crossorigin src="/assets/gone.js"></script>')).toThrow("index.html loads assets/gone.js, which the release doesn't have");
  });

  it("keeps the earlier environment releases' folders from --previous beside its own, each file lazy and out of the budgets, and names each release's folder", async () => {
    // The release the host serves now: py-2026.10's assets, and a folder from before releases had names
    write('assets/environment.json', JSON.stringify({ release: 'py-2026.10' }));
    const previous = join(root, 'previous');
    const before = await release({ out: previous });
    expect(before.environmentRelease).toBe('py-2026.10');
    expect(JSON.parse(readFileSync(join(previous, RELEASES_FILE), 'utf8'))).toEqual({ 'py-2026.10': before.pyodidePath });
    write('previous/pyodide/0000000000000000/pyodide-lock.json', JSON.stringify(LOCK));

    write('assets/environment.json', JSON.stringify({ release: 'py-2026.11' }));
    write('app/monoserver.worker.js', 'console.log(`${import.meta.env.BASE_URL}${__PYODIDE_PATH__}`, __PYODIDE_RELEASES__);\n');
    const alone = budgetSizes(await release(), read('index.html'));
    const built = await release({ previous });
    const [old, now] = [before.pyodidePath, built.pyodidePath];
    expect(old).not.toBe(now);
    expect(built.earlierReleases).toEqual({ 'py-2026.10': old });
    expect(JSON.parse(read(RELEASES_FILE))).toEqual({ 'py-2026.10': old, 'py-2026.11': now });
    // The monoserver's worker gets both
    expect(scripts()).toContain(`{"py-2026.10":\`${old}\`,"py-2026.11":\`${now}\`}`);

    // Both folders whole, side by side, but the one with no name
    expect(await hashFolder(join(out, old), (path) => !path.endsWith('.br'))).toEqual(await hashFolder(join(previous, old), (path) => !path.endsWith('.br')));
    expect(await hashFolder(join(out, now), (path) => !path.endsWith('.br'))).toEqual(await hashFolder(assets));
    expect(existsSync(join(out, 'pyodide/0000000000000000'))).toBe(false);
    const earlier = built.release.files.filter((file) => file.path.startsWith(old));
    expect(earlier.map((file) => file.path).sort()).toEqual(before.release.files.filter((file) => file.path.startsWith(old)).map((file) => file.path).sort());
    expect(earlier.every((file) => file.lazy && !file.install && file.immutable)).toBe(true);
    expect(built.release.files.some((file) => file.path === RELEASES_FILE)).toBe(false);
    expect(sizes(built).pyodideEarlier.files).toBe(earlier.length);
    expect(budgetSizes(built, read('index.html')).installSet.files.length).toBe(alone.installSet.files.length);
    expect(budgetSizes(built, read('index.html')).installSet.files.some((file) => file.startsWith(old))).toBe(false);
    expect(budgetSizes(built, read('index.html')).pythonFirstVisit.files.some((file) => file.startsWith(old))).toBe(false);

    // The next release keeps both
    const next = join(root, 'next');
    write('assets/environment.json', JSON.stringify({ release: 'py-2026.12' }));
    const after = await release({ out: next, previous: out });
    expect(after.earlierReleases).toEqual({ 'py-2026.10': old, 'py-2026.11': now });
  });

  it("keeps the earlier environment releases' webR folders beside its own, each file lazy, names each, and refuses webR of another release", async () => {
    write('assets/environment.json', JSON.stringify({ release: 'py-2026.10' }));
    writeWebR('py-2026.10');
    const previous = join(root, 'previous');
    const before = await release({ out: previous, webr: join(root, 'webr') });
    expect(before.webrRelease).toBe('py-2026.10');
    expect(JSON.parse(readFileSync(join(previous, WEBR_RELEASES_FILE), 'utf8'))).toEqual({ 'py-2026.10': before.webrPath });
    // A webR folder from before webr.json named its release stays behind
    write('previous/webr/0000000000000000/webr.json', JSON.stringify({ webr: '0.6.0', r: '4.6.0', packages: [], files: {} }));

    write('assets/environment.json', JSON.stringify({ release: 'py-2026.11' }));
    writeWebR('py-2026.11');
    write('app/monoserver.worker.js', 'console.log(`${import.meta.env.BASE_URL}${__PYODIDE_PATH__}`, __PYODIDE_RELEASES__, __WEBR_RELEASES__);\n');
    const built = await release({ previous, webr: join(root, 'webr') });
    const [old, now] = [before.webrPath!, built.webrPath!];
    expect(old).not.toBe(now);
    expect(built.earlierWebRReleases).toEqual({ 'py-2026.10': old });
    expect(JSON.parse(read(WEBR_RELEASES_FILE))).toEqual({ 'py-2026.10': old, 'py-2026.11': now });
    // The monoserver's worker gets both
    expect(scripts()).toContain(`{"py-2026.10":\`${old}\`,"py-2026.11":\`${now}\`}`);
    expect(await hashFolder(join(out, old), (path) => !path.endsWith('.br'))).toEqual(await hashFolder(join(previous, old), (path) => !path.endsWith('.br')));
    expect(await hashFolder(join(out, now), (path) => !path.endsWith('.br'))).toEqual(await hashFolder(join(root, 'webr')));
    expect(existsSync(join(out, 'webr/0000000000000000'))).toBe(false);
    const earlier = built.release.files.filter((file) => file.path.startsWith(old));
    expect(earlier.map((file) => file.path).sort()).toEqual(before.release.files.filter((file) => file.path.startsWith(old)).map((file) => file.path).sort());
    expect(earlier.every((file) => file.lazy && !file.install && file.immutable)).toBe(true);
    expect(built.release.files.some((file) => file.path === WEBR_RELEASES_FILE)).toBe(false);
    // In the earlier releases' part, and out of the webR one
    const parts = sizes(built);
    expect(parts.pyodideEarlier.files).toBe(earlier.length + built.release.files.filter((file) => file.path.startsWith(built.earlierReleases['py-2026.10']!)).length);
    expect(parts.webr.files).toBe(built.release.files.filter((file) => file.path.startsWith(now) || /^assets\/webr\.worker-/.test(file.path)).length);

    // webR's assets of another release than Python's fail the build
    writeWebR('py-2026.10');
    await expect(release({ webr: join(root, 'webr') })).rejects.toThrow(/holds webR's assets of environment release py-2026\.10, and .* the Pyodide host's of py-2026\.11: build both from the same tree/);
  });

  it("names an earlier release's webR folder as it names a Pyodide one", () => {
    const previous = join(root, 'previous');
    const named = (folder: string, release?: string) => write(`previous/webr/${folder}/webr.json`, JSON.stringify(release === undefined ? {} : { release }));
    named('aaaa', 'py-2026.10');
    named('bbbb', 'py-2026.10');
    named('cccc', 'py-2026.11');
    named('dddd');
    expect(earlierWebRReleases(previous, 'webr/ffff/', 'py-2026.12')).toEqual({ 'py-2026.10': 'webr/bbbb/', 'py-2026.11': 'webr/cccc/' });
    write(`previous/${WEBR_RELEASES_FILE}`, JSON.stringify({ 'py-2026.10': 'webr/aaaa/' }));
    expect(earlierWebRReleases(previous, undefined, undefined)).toEqual({ 'py-2026.10': 'webr/aaaa/', 'py-2026.11': 'webr/cccc/' });
    const warn = vi.fn();
    expect(earlierWebRReleases(previous, 'webr/ffff/', 'py-2026.11', warn)).toEqual({ 'py-2026.10': 'webr/aaaa/' });
    expect(warn).toHaveBeenCalledWith('py-2026.11 was built again: its folder is now webr/ffff/, not webr/cccc/');
  });

  it("names an earlier release's folder from the releases file, and the new build's own name in another folder wins", () => {
    const previous = join(root, 'previous');
    const named = (folder: string, release?: string) => write(`previous/pyodide/${folder}/environment.json`, JSON.stringify(release === undefined ? {} : { release }));
    named('aaaa', 'py-2026.10');
    named('bbbb', 'py-2026.10');
    named('cccc', 'py-2026.11');
    named('dddd');
    // Without the file, the last folder of a name
    expect(earlierReleases(previous, 'pyodide/ffff/', 'py-2026.12')).toEqual({ 'py-2026.10': 'pyodide/bbbb/', 'py-2026.11': 'pyodide/cccc/' });
    write(`previous/${RELEASES_FILE}`, JSON.stringify({ 'py-2026.10': 'pyodide/aaaa/', 'py-2026.11': 'pyodide/gone/' }));
    expect(earlierReleases(previous, 'pyodide/ffff/', 'py-2026.12')).toEqual({ 'py-2026.10': 'pyodide/aaaa/', 'py-2026.11': 'pyodide/cccc/' });
    const warn = vi.fn();
    expect(earlierReleases(previous, 'pyodide/ffff/', 'py-2026.11', warn)).toEqual({ 'py-2026.10': 'pyodide/aaaa/' });
    expect(warn).toHaveBeenCalledWith('py-2026.11 was built again: its folder is now pyodide/ffff/, not pyodide/cccc/');
    expect(earlierReleases(join(root, 'nothing'), 'pyodide/ffff/', 'py-2026.12')).toEqual({});
  });

  it('follows the base', async () => {
    await release({ vite: { base: '/app/' } });
    expect(JSON.parse(read('manifest.webmanifest'))).toMatchObject({ start_url: '/app/', scope: '/app/', icons: expect.arrayContaining([{ src: '/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }]) });
    expect(read('index.html')).toContain('href="/app/manifest.webmanifest"');
  });

  it("takes Pyodide's own files from jsDelivr with PYODIDE_SOURCE=cdn, and lists each with the hash it pins", async () => {
    const cdn = 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/';
    const fallback = 'https://mirror.example.com/pyodide/314.0.7/';
    // The files the repo pins: the npm package's core, and the release's packages with its lock
    const core = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'];
    for (const file of core) {
      write(`npm/${file}`, `npm's ${file}`);
    }
    const ownPackages = ['numpy', 'scipy', 'statsmodels'] as const;
    for (const name of ownPackages) {
      write(`release/${LOCK.packages[name].file_name}`, `release's ${name}`);
    }
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
    const lock = { info: LOCK.info, packages: Object.fromEntries(ownPackages.map((name) => [name, { ...LOCK.packages[name], sha256: sha256(`release's ${name}`) }])) };
    vi.stubEnv('ARTIFACT_SCAN_TERMS', 'Initech');
    const built = await release({ pyodide: { url: cdn, fallback }, pinsFrom: { core: join(root, 'npm'), packages: join(root, 'release'), lock: lock as never } });
    const p = built.pyodidePath;

    // The app's folder holds the rest, with a lock that names Pyodide's packages by their URLs
    const served = built.release.files.filter((file) => file.path.startsWith(p)).map((file) => file.path.slice(p.length));
    expect(served.sort()).toEqual([
      ...['pyodide-host', 'bridge-core', 'microquant-brickutils', 'microquant-examples', 'ta'].map((name) => LOCK.packages[name as keyof typeof LOCK.packages].file_name),
      ...LIBRARY_FILES, 'pyodide-lock.json',
    ].sort());
    const servedLock = JSON.parse(read(`${p}pyodide-lock.json`)) as typeof LOCK;
    expect(servedLock.packages.numpy).toEqual({ ...LOCK.packages.numpy, file_name: `${cdn}${LOCK.packages.numpy.file_name}`, sha256: sha256("release's numpy") });
    expect(servedLock.packages['pyodide-host'].file_name).toBe(LOCK.packages['pyodide-host'].file_name);

    // release.json lists each external file by its URL, with its size and hash, and its fallback
    const external = built.release.files.filter((file) => file.path.startsWith('https://'));
    const listed = (name: string, body: string, marks: object) => ({ path: `${cdn}${name}`, size: body.length, sha256: sha256(body), immutable: true, ...marks });
    expect(external).toEqual([
      ...core.map((file) => listed(file, `npm's ${file}`, { install: true })),
      listed(LOCK.packages.numpy.file_name, "release's numpy", { install: true }),
      listed(LOCK.packages.scipy.file_name, "release's scipy", { install: false, lazy: true }),
      listed(LOCK.packages.statsmodels.file_name, "release's statsmodels", { install: false, lazy: true }),
    ].sort((a, b) => (a.path < b.path ? -1 : 1)));
    expect(built.release.fallbacks).toEqual({ [cdn]: fallback });
    expect(parseRelease(JSON.parse(read('release.json')))).toEqual(built.release);

    // The window gets the same pins, the artifact scan read the app's files, and the budgets count only them
    expect(built.pyodideCdn).toEqual({ url: cdn, fallback, sha256: Object.fromEntries(external.map((file) => [file.path.slice(cdn.length), file.sha256])) });
    expect(scripts()).toContain(cdn);
    expect(built.scan).toMatchObject({ files: built.release.files.length - external.length + 2, terms: 1 });
    expect(budgetSizes(built, read('index.html')).installSet.files.some((file) => file.startsWith('https://'))).toBe(false);
  });

  it('gives the same release for the same app and assets', async () => {
    const first = (await release()).release;
    expect((await release()).release).toEqual(first);
  });

  it('keeps the source maps of a release that sends error reports beside it, never in it, and gives its scripts debug IDs', async () => {
    const built = await release({ reports: { sentryDsn: 'https://0123456789abcdef@o42.ingest.us.sentry.io/4507', plausibleDomain: 'dagboard.ai' } });
    expect(built.sourceMaps).toBe(`${out}-sourcemaps`);
    expect(built.release.files.filter((file) => file.path.endsWith('.map'))).toEqual([]);
    const page = readdirSync(join(out, 'assets')).filter((file) => file.endsWith('.js') && !file.startsWith('monoserver.worker-'));
    expect(page.length).toBeGreaterThan(0);
    for (const file of page) {
      expect(read(`assets/${file}`), file).toMatch(/^\{try\{let g=globalThis/);
      expect(read(`assets/${file}`), file).not.toContain('sourceMappingURL');
      expect(existsSync(join(`${out}-sourcemaps`, 'assets', `${file}.map`)), file).toBe(true);
    }

    // Without a DSN, none
    expect((await release({ reports: {} })).sourceMaps).toBeUndefined();
    expect(existsSync(`${out}-sourcemaps`)).toBe(true);
    expect(scripts()).not.toContain('_sentryDebugIds');
  });

  it("uploads the source maps with sentry-cli at its version, for the release's build", () => {
    expect(SENTRY_CLI).toMatch(/^@sentry\/cli@\d+\.\d+\.\d+$/);
    expect(sourceMapsUpload('/out-sourcemaps', BUILD)).toEqual(['--yes', SENTRY_CLI, 'sourcemaps', 'upload', '--release', BUILD, '/out-sourcemaps']);
  });

  it('needs the assets', async () => {
    await expect(release({ assets: join(root, 'none') })).rejects.toThrow(`${join(root, 'none')} has no Pyodide assets`);
  });

  it("is not the app's own build, which has no Service Worker, manifest or release", async () => {
    await build(mergeConfig(appConfig({ assets, webr: join(root, 'no-webr'), defaultSources: false }), { root: app, configFile: false, logLevel: 'silent', build: { outDir: out } }));
    expect((await listFiles(out)).filter((path) => !path.startsWith('assets/') && !path.startsWith('pyodide/'))).toEqual(['favicon.ico', 'handoff.html', 'index.html', 'licenses.txt', 'pyodide-frame.html', 'widget-frame.html', ...SAMPLE_FILES].sort());
    expect(existsSync(join(out, 'pyodide', 'pyodide-lock.json'))).toBe(true);
    expect(read('index.html')).not.toContain('manifest');
    expect(scripts()).toContain('pyodide/');
    expect(scripts()).not.toContain(BUILD);
  });
});

describe('initialFiles', () => {
  it("gives index.html's scripts, the modules it preloads and its stylesheets, under the base", () => {
    const html = [
      '<script type="module" crossorigin src="/app/assets/index-a.js"></script>',
      '<link rel="modulepreload" crossorigin href="/app/assets/vendor-b.js">',
      '<link rel="stylesheet" crossorigin href="/app/assets/index-c.css">',
      '<link rel="icon" href="/app/favicon.ico">',
    ].join('\n');
    expect(initialFiles(html, '/app/')).toEqual({ scripts: ['assets/index-a.js', 'assets/vendor-b.js'], styles: ['assets/index-c.css'] });
  });
});

describe('lockFiles', () => {
  it("gives a package's file and its dependencies', and fails on one the lock lacks", () => {
    expect(lockFiles(LOCK, HOST_PACKAGE)).toEqual([LOCK.packages['bridge-core'].file_name, LOCK.packages.numpy.file_name, LOCK.packages['pyodide-host'].file_name]);
    expect(() => lockFiles({ packages: { a: { file_name: 'a.whl', depends: ['b'] } } }, 'a')).toThrow('pyodide-lock.json has no b, which a depends on');
    expect(() => lockFiles(LOCK, 'microquant-x', 'a wheel the build makes')).toThrow('pyodide-lock.json has no microquant-x, a wheel the build makes');
  });
});

describe('build/release.ts', () => {
  it('loads in Node, as npm runs it, and names the build after the version and the commit', () => {
    const node = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', "await import('./build/release.ts')"], { cwd: APP, encoding: 'utf8' });
    expect(node.stderr).toBe('');
    expect(node.status).toBe(0);
    expect(defaultBuild()).toMatch(/^0\.1\.0\+[0-9a-f]{12}$/);
  });
});
