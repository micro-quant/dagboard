// The app's release build, outside npm test and CI's build:
//   npm run build:release --workspace @microquant/app [-- --assets <dir>] [--webr <dir>] [--out <dir>]
//     [--build <build>] [--quality <0-11>] [--page <file.html>]... [--trusted-root <file.json>] [--previous <dir>]
// It builds the Pyodide host's assets, unless --assets names a folder that holds them
// already, and gives them the folder pyodide/<h>/, where <h> is 16 hex characters of the SHA-256
// over their paths and hashes, so new assets are a new folder and the files inside keep their
// names. It builds the webR host's assets too, unless --webr names a folder that holds them,
// into webr/<h>/, every file of which is lazy, as is the webR host's worker script, so a window
// fetches and caches them only when its first R brick runs. It builds the app into <dir>, dist/ by default and emptied first, with that path and a
// web manifest (appConfig({ release }) in vite.config.ts), and adds @microquant/release's sw.js,
// release.json and the .br files, once the artifact scan finds nothing in the folder, inside its
// zips and wheels too. It builds the dagboard.ai site's docs, legal pages and gallery
// into <dir> too, with their own files in site/, which release.json leaves out and names as
// the host's own pages, so the Service Worker leaves them to the network. <build> is <version>+<12 hex of the commit> by default, from
// package.json and git, and Brotli's quality is 11. It prints the files' sizes, and the release's
// three budgets: the initial JavaScript, Python's first visit and the install set, with
// Brotli, and the first load's JavaScript at quality 11 against its 400 KiB. Each --page is built as a page of the release too, at its path in the app's folder, as the
// browser tests' pages are (e2e/global-setup.ts). Relative paths are from the folder npm was run in.
// --trusted-root is for the browser tests only: the release verifies widget packages' provenance
// against that Sigstore trusted root, their fake Sigstore's, rather than Sigstore's own.
// With SENTRY_DSN set, the release sends error reports, and its hidden source maps go in
// <dir>-sourcemaps/, beside it (vite/source-maps.ts): with SENTRY_AUTH_TOKEN,
// SENTRY_ORG and SENTRY_PROJECT set too, sentry-cli uploads them to Sentry for the release. It
// prints the page's CSP, with the hosts that SENTRY_DSN and PLAUSIBLE_DOMAIN add, for the host.
// With PYODIDE_SOURCE=cdn (vite/pyodide-source.ts), the release takes Pyodide's own files from
// jsDelivr's copy of the pinned release: its pyodide/<h>/ holds the assets without them
// (@microquant/pyodide-host/cdn), with a lock that names Pyodide's packages by their URLs, and
// release.json lists each of those files by its URL with the size and SHA-256 the repo pins, as
// the app does, so the Service Worker precaches them and the window checks them. A
// PYODIDE_FALLBACK_URL is a second folder with the same files, tried when jsDelivr fails.
// --previous is the folder of the release the host serves now: the build keeps the folder
// pyodide/<h>/ of each release of the managed Python environment it holds, by the name in its
// environment.json, such as py-2026.10, so that a workspace whose lock pins an earlier release
// runs it. pyodide/releases.json names each release's folder, and the newest build of a name wins.
// release.json lists the earlier folders' files as lazy, so a window fetches them only once a
// workspace runs that release, and the budgets leave them out. The webR host's assets are part of
// the same release, which their webr.json names: the build keeps each release's webr/<h>/
// too, which webr/releases.json names, and refuses webR assets of another release than the Pyodide
// host's. With APP_DEFAULT_SOURCES=on, the default sources' archives, in default-sources/, hold
// their hashes in their names, and are no install files: release.json lists them as background
// files, or as lazy ones where default-sources.json fetches them on first use. The libraries those
// sources hold then run from the archives, so their wheels and their files in the assets'
// libraries/ are lazy, out of the install set and the background (fromArchives).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import { isEnvironmentRelease } from '@microquant/contracts/repo-layout';
import { SCHEMA_VERSION } from '@microquant/monoserver/store/database';
import { HOST_PACKAGE } from '@microquant/pyodide-host/assets';
import { ENVIRONMENT_FILE } from '@microquant/pyodide-host/environment';
import { cdnAssets, type CdnOptions, type ExternalFile } from '@microquant/pyodide-host/cdn';
import { lazyPackages, wheels } from '@microquant/pyodide-host/plan';
import type { PinnedFiles } from '@microquant/pyodide-host/relay';
import { isExternal, type Release, type ReleaseFile } from '@microquant/release';
import { compressFolder, hashFolder, listFiles, releaseId, serviceWorkerScript, writeRelease, type Compressed } from '@microquant/release/build';
import { build as viteBuild, mergeConfig, type InlineConfig } from 'vite';
import { siteConfig } from '../../../site/vite.config.ts';
import { isSitePath } from '../../../site/vite/pages.ts';
import { appConfig } from '../vite.config.ts';
import { failOnHits, nameCount, namesRead, scanFolder, scanTerms, termsRead, variableCount } from '../vite/artifact-scan.ts';
import { defaultSourcesLibraries, defaultSourcesOn, readDefaultSources } from '../vite/default-sources.ts';
import { pagePolicy } from '../vite/headers.ts';
import { PYODIDE_ASSETS, PYODIDE_PATH } from '../vite/pyodide-assets.ts';
import { WEBR_ASSETS, WEBR_PATH } from '../vite/webr-assets.ts';
import { MANIFEST as WEBR_MANIFEST } from '@microquant/webr-host/plan';
import { pyodideCdn, type PyodideCdn } from '../vite/pyodide-source.ts';
import { reportSettings, type ReportSettings } from '../vite/reports.ts';
import { accountSettings, type AccountSettings } from '../vite/account.ts';
import { sourceMapsDir } from '../vite/source-maps.ts';

/** The app's folder. */
export const APP = dirname(dirname(fileURLToPath(import.meta.url)));

/** The Service Worker's file, at the base. */
const SERVICE_WORKER_FILE = 'sw.js';

/** What a worker loads from the assets before the host's packages: Pyodide's core, the standard library and the lock. */
export const PYODIDE_START = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

const USAGE = 'Usage: npm run build:release --workspace @microquant/app [-- --assets <dir>] [--webr <dir>] [--out <dir>] [--build <build>] [--quality <0-11>] [--page <file.html>]... [--trusted-root <file.json>] [--previous <dir>]';

/** The file under the release's folder that names each environment release's folder, pyodide/<h>/, by the release's name. */
export const RELEASES_FILE = `${PYODIDE_PATH}releases.json`;

/** Each environment release's webR folder, webr/<h>/, by its name, for the next release build. */
export const WEBR_RELEASES_FILE = `${WEBR_PATH}releases.json`;

export interface ReleaseBuildOptions {
  /** The Pyodide host's assets, built. */
  assets: string;
  /** The webR host's assets. Default: its dist/. Where they aren't built, the release has none, and no R brick runs. */
  webr?: string;
  /** Where the release goes. It's emptied first. */
  out: string;
  /** `<version>+<12 hex of the commit>`. */
  build: string;
  /** Brotli's, from 0 to 11. Default: 11. */
  quality?: number;
  /** The app's folder. Default: APP. */
  root?: string;
  /** Merged over the app's config, such as for more pages. */
  vite?: InlineConfig;
  /** Where error reports go and what page views count for. Default: SENTRY_DSN's and PLAUSIBLE_DOMAIN's, or neither. */
  reports?: ReportSettings;
  /** Subscribers' accounts. Default: APP_FIREBASE_API_KEY's and APP_FIREBASE_PROJECT_ID's, or none. */
  account?: AccountSettings;
  /** The browser tests' trusted root for widget packages' provenance. Default: none, so Sigstore's own. */
  trustedRoot?: TrustedRoot;
  /** Where Pyodide's own files come from: jsDelivr's folders, or the assets with none. Default: PYODIDE_SOURCE's. */
  pyodide?: PyodideCdn;
  /** Where the build finds the files it pins for them, and the release's lock. Default: the npm package's folder and the assets' own. */
  pinsFrom?: Omit<CdnOptions, 'url'>;
  /**
   * Whether the release holds the site's docs, legal pages and gallery, which count page
   * views for SITE_PLAUSIBLE_DOMAIN's Plausible site and name SITE_APP_URL's host. Default: yes.
   */
  site?: boolean;
  /**
   * The release the host serves now, whose environment releases' folders the release keeps beside
   * its own. Default: none, so the release has its own alone.
   */
  previous?: string;
  /** Says that a release's name was built again, in another folder. Default: console.warn. */
  warn?: (message: string) => void;
  /** Whether every workspace has the default sources default-sources.json pins. Default: APP_DEFAULT_SOURCES's, or none. */
  defaultSources?: boolean;
}

/** The site's pages in the release at `out`, by their folders, which the host serves itself. */
export const sitePages = async (out: string): Promise<string[]> =>
  (await listFiles(out)).filter((file) => file.endsWith('/index.html') && isSitePath(`/${file}`)).map((file) => file.slice(0, -'index.html'.length));

export interface ReleaseBuild {
  release: Release;
  /** pyodide/<h>/. */
  pyodidePath: string;
  /** Its environment release's name, such as py-2026.10, from its assets' environment.json, where they name one. */
  environmentRelease?: string;
  /** The earlier environment releases' folders the release keeps, pyodide/<h>/, by the release's name. */
  earlierReleases: Record<string, string>;
  /** webr/<h>/, where the release has webR's assets. */
  webrPath?: string;
  /** The environment release its webR assets are, from their webr.json, where they name one: environmentRelease. */
  webrRelease?: string;
  /** The earlier environment releases' webR folders the release keeps, webr/<h>/, by the release's name. */
  earlierWebRReleases: Record<string, string>;
  /** Pyodide's own files outside the app, when the release takes them from jsDelivr, and their folders. */
  pyodideCdn?: PinnedFiles;
  /** Each file's size, and its .br's, by path. */
  compressed: Compressed[];
  /**
   * The artifact scan's: the files it read, those inside archives not counted, the terms
   * ARTIFACT_SCAN_TERMS gave, and the enterprise names the list in ARTIFACT_SCAN_NAMES_FILE gave,
   * where it's set.
   */
  scan: { files: number; terms: number; names?: number };
  /** Where error reports go and what page views count for. */
  reports: ReportSettings;
  /** Subscribers' accounts, when the release offers sign-in. */
  account?: AccountSettings;
  /** The folder of the source maps, beside the release's, when it sends error reports. */
  sourceMaps?: string;
}

/** pyodide/<h>/ for the assets in `dir`. */
export async function pyodidePath(dir: string): Promise<string> {
  return `${PYODIDE_PATH}${releaseId(await hashFolder(dir)).slice(0, 16)}/`;
}

/** The environment release that the Pyodide host's assets in `dir` name in their environment.json, or undefined for assets that name none. */
function environmentReleaseOf(dir: string): string | undefined {
  const file = join(dir, ENVIRONMENT_FILE);
  if (!existsSync(file)) {
    return undefined;
  }
  const { release } = JSON.parse(readFileSync(file, 'utf8')) as { release?: unknown };
  return typeof release === 'string' && isEnvironmentRelease(release) ? release : undefined;
}

/** The environment release that the webR host's assets in `dir` name in their webr.json, or undefined for assets that name none. */
function webrReleaseOf(dir: string): string | undefined {
  const file = join(dir, WEBR_MANIFEST);
  if (!existsSync(file)) {
    return undefined;
  }
  const { release } = JSON.parse(readFileSync(file, 'utf8')) as { release?: unknown };
  return typeof release === 'string' && isEnvironmentRelease(release) ? release : undefined;
}

// Where a release keeps a runtime's folders, each named by its hash, the file that names each
// release's, and how a folder names its release
interface ReleaseFolders {
  root: string;
  file: string;
  releaseOf: (dir: string) => string | undefined;
}

const PYODIDE_FOLDERS: ReleaseFolders = { root: PYODIDE_PATH, file: RELEASES_FILE, releaseOf: environmentReleaseOf };
const WEBR_FOLDERS: ReleaseFolders = { root: WEBR_PATH, file: WEBR_RELEASES_FILE, releaseOf: webrReleaseOf };

/**
 * The earlier environment releases' folders that the release in `previous` holds, by name:
 * those its RELEASES_FILE names, and each other folder pyodide/<h>/ by its environment.json, but
 * `current`, the new build's, which its folder `path` holds. A release whose name the new build has
 * too, in another folder, is the new build's, as `warn` says. Folders that name no release, from
 * before releases had names, stay behind, since no workspace pins them.
 */
export const earlierReleases = (previous: string, path: string, current: string | undefined, warn: (message: string) => void = console.warn): Record<string, string> =>
  keptFolders(PYODIDE_FOLDERS, previous, path, current, warn);

/**
 * The earlier environment releases' webR folders that the release in `previous` holds, by name,
 * as earlierReleases() finds the Pyodide host's: by WEBR_RELEASES_FILE and each folder
 * webr/<h>/'s webr.json, but `current`'s, the new build's, which `path` holds, if it has webR's assets.
 */
export const earlierWebRReleases = (previous: string, path: string | undefined, current: string | undefined, warn: (message: string) => void = console.warn): Record<string, string> =>
  keptFolders(WEBR_FOLDERS, previous, path ?? '', current, warn);

function keptFolders({ root: under, file, releaseOf }: ReleaseFolders, previous: string, path: string, current: string | undefined, warn: (message: string) => void): Record<string, string> {
  const root = join(previous, under);
  if (!existsSync(root)) {
    return {};
  }
  const found: Record<string, string> = {};
  for (const entry of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const folder = `${under}${entry.name}/`;
    const release = releaseOf(join(previous, folder));
    if (release !== undefined) {
      found[release] = folder;
    }
  }
  // The folder the previous build named for each release, where it holds it still
  const named = existsSync(join(previous, file)) ? JSON.parse(readFileSync(join(previous, file), 'utf8')) as Record<string, unknown> : {};
  for (const [release, folder] of Object.entries(named)) {
    if (typeof folder === 'string' && found[release] !== undefined && releaseOf(join(previous, folder)) === release) {
      found[release] = folder;
    }
  }
  if (current !== undefined && found[current] !== undefined) {
    if (found[current] !== path) {
      warn(`${current} was built again: its folder is now ${path}, not ${found[current]}`);
    }
    delete found[current];
  }
  return Object.fromEntries(Object.entries(found).filter(([, folder]) => folder !== path).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** webr/<h>/ for the webR host's assets in `dir`. */
export async function webrPath(dir: string): Promise<string> {
  return `${WEBR_PATH}${releaseId(await hashFolder(dir)).slice(0, 16)}/`;
}

/** The script of the webR host's worker (src/workers.ts), which only an R brick loads. */
export const WEBR_WORKER_SCRIPT = /^assets\/webr\.worker-[\w-]+\.js$/;

/** Whether a file of the release is webR's, which a window fetches and caches only when its first R brick runs. */
export const isWebR = (file: string): boolean => file.startsWith(WEBR_PATH) || WEBR_WORKER_SCRIPT.test(file);

/** The lock's files of `name` and every package it depends on, as the lock lists them. `what` says what `name` is. */
export function lockFiles(lock: { packages: Record<string, { file_name: string; depends: string[] }> }, name: string, what = 'the host\'s package'): string[] {
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (pkg: string, from: string) => {
    if (seen.has(pkg)) {
      return;
    }
    seen.add(pkg);
    const entry = lock.packages[pkg];
    if (entry === undefined) {
      throw new Error(`pyodide-lock.json has no ${pkg}, ${from}`);
    }
    files.add(entry.file_name);
    entry.depends.forEach((dep) => visit(dep, `which ${pkg} depends on`));
  };
  visit(name, what);
  return [...files].sort();
}

/**
 * Whether a window needs a file under pyodide/<h>/ before it switches: what a worker loads to
 * start, the managed environment's environment.json, and the libraries, both their files
 * and the wheels the build makes of them and of their sdists, such as ta. `built` names
 * those wheels in the lock. The allow-list's packages, such as scipy, wait for their first import,
 * or for a dagboard whose libraries declare them (pyodideLazy).
 */
export function pyodideInstall(assets: string, built = wheels().map((wheel) => wheel.name)): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const install = new Set([
    ...PYODIDE_START, ...lockFiles(lock, HOST_PACKAGE), ...built.flatMap((name) => lockFiles(lock, name, 'a wheel the build makes')),
  ]);
  return (path) => install.has(path) || path === ENVIRONMENT_FILE || path.startsWith('libraries/');
}

/**
 * Whether a window caches a file under pyodide/<h>/ only when a brick first imports it, rather
 * than in the background: the managed environment's optional packages and what only they
 * need, as `names` lists them in the lock. A name the lock lacks marks nothing.
 */
export function pyodideLazy(assets: string, names = lazyPackages()): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const lazy = new Set(names.flatMap((name) => lock.packages[name]?.file_name ?? []));
  return (path) => lazy.has(path);
}

/**
 * Whether a file under pyodide/<h>/ is one that the default sources' archives stand in for, in a
 * build with them: the wheel of each of `libraries`, the libraries they hold, as `built` names it in
 * the lock, and its file in libraries/. The monoserver lists those libraries' bricks from the
 * archives' library files, and the workers import their code from the archives' packages and attach
 * their R code from the archives' folders, so a window that runs the app's release fetches none of
 * these. They stay in the assets, lazy, for what may still ask for one: a workspace's own code that
 * imports a library by hand where its archive couldn't be read.
 */
export function fromArchives(assets: string, libraries: readonly string[], built = wheels()): (path: string) => boolean {
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Parameters<typeof lockFiles>[0];
  const held = new Set(libraries);
  const files = new Set([
    ...built.flatMap((wheel) => (wheel.library !== undefined && held.has(wheel.library.name) ? lock.packages[wheel.name]?.file_name ?? [] : [])),
    ...libraries.map((name) => `libraries/${name}.json`),
  ]);
  return (path) => files.has(path);
}

/** The pins of `files`, Pyodide's own outside the app, in the folders that `cdn` names, as the window checks them. */
const pinnedFiles = (cdn: PyodideCdn, files: readonly ExternalFile[]): PinnedFiles => ({
  ...cdn, sha256: Object.fromEntries(files.map((file) => [file.name, file.sha256])),
});

/** Builds the release into `out`. */
export async function buildRelease({
  assets, webr = WEBR_ASSETS, out, build, quality = 11, root = APP, vite = {}, reports = reportSettings(), account = accountSettings(), trustedRoot, pyodide = pyodideCdn(), pinsFrom = {},
  site = true, previous, warn = console.warn, defaultSources = defaultSourcesOn(),
}: ReleaseBuildOptions): Promise<ReleaseBuild> {
  if (!existsSync(join(assets, 'pyodide-lock.json'))) {
    throw new Error(`${assets} has no Pyodide assets: build them with npm run build:assets --workspace @microquant/pyodide-host`);
  }
  // Where Pyodide's own files come from jsDelivr, the assets without them, made beside
  const made = pyodide === undefined ? undefined : mkdtempSync(join(tmpdir(), 'pyodide-cdn-'));
  try {
    const external = made === undefined ? [] : cdnAssets(assets, made, { ...pinsFrom, url: pyodide!.url });
    const served = made ?? assets;
    const pinned = pyodide === undefined ? undefined : pinnedFiles(pyodide, external);
    const path = await pyodidePath(served);
    // The files of the libraries the default sources hold, which their archives stand in for
    const archived = fromArchives(served, defaultSources ? defaultSourcesLibraries() : []);
    const pyodideInstallFile = pyodideInstall(served);
    const install = (file: string) => pyodideInstallFile(file) && !archived(file);
    const pyodideLazyFile = pyodideLazy(served);
    const lazy = (file: string) => pyodideLazyFile(file) || archived(file);
    const rPath = existsSync(join(webr, WEBR_MANIFEST)) ? await webrPath(webr) : undefined;
    // Each environment release's folder, the earlier ones the host keeps and this build's
    const environmentRelease = environmentReleaseOf(served);
    const earlier = previous === undefined ? {} : earlierReleases(previous, path, environmentRelease, warn);
    const releases = { ...earlier, ...(environmentRelease !== undefined && { [environmentRelease]: path }) };
    // And webR's, of the same release
    const webrRelease = rPath === undefined ? undefined : webrReleaseOf(webr);
    if (webrRelease !== undefined && environmentRelease !== undefined && webrRelease !== environmentRelease) {
      throw new Error(`${webr} holds webR's assets of environment release ${webrRelease}, and ${assets} the Pyodide host's of ${environmentRelease}: build both from the same tree`);
    }
    const rEarlier = previous === undefined ? {} : earlierWebRReleases(previous, rPath, webrRelease, warn);
    const rReleases = { ...rEarlier, ...(webrRelease !== undefined && rPath !== undefined && { [webrRelease]: rPath }) };
    const earlierFolders = [...Object.values(earlier), ...Object.values(rEarlier)];
    const isEarlier = (file: string) => earlierFolders.some((folder) => file.startsWith(folder));
    // The default sources' archives, which a build with them has
    const { archives } = readDefaultSources();
    const isDefaultSource = (file: string) => file.startsWith(archives.url);
    const config: InlineConfig = { root, configFile: false, logLevel: 'warn', build: { outDir: out, emptyOutDir: true } };
    const app = appConfig({
      assets: served, creditedAssets: assets, webr,
      release: {
        build, schema: SCHEMA_VERSION, pyodidePath: path, pyodideReleases: releases, ...(pinned && { pyodideCdn: pinned }), ...(rPath && { webrPath: rPath }),
        webrReleases: rReleases,
      },
      reports,
      ...(account && { account }),
      ...(trustedRoot && { trustedRoot }),
      defaultSources,
    });
    await viteBuild(mergeConfig(mergeConfig(app, config), vite));
    if (site) {
      await viteBuild({ ...siteConfig({ outDir: out }), configFile: false, logLevel: 'warn' });
    }
    writeFileSync(join(out, SERVICE_WORKER_FILE), serviceWorkerScript());
    // The earlier releases' folders as they were, but their .br files, which the release writes again
    for (const folder of earlierFolders) {
      cpSync(join(previous!, folder), join(out, folder), { recursive: true, filter: (source) => !source.endsWith('.br') });
    }
    if (Object.keys(releases).length > 0) {
      writeFileSync(join(out, RELEASES_FILE), `${JSON.stringify(releases, null, 2)}\n`);
    }
    if (Object.keys(rReleases).length > 0) {
      writeFileSync(join(out, WEBR_RELEASES_FILE), `${JSON.stringify(rReleases, null, 2)}\n`);
    }
    const release = await writeRelease(out, {
      build,
      schema: SCHEMA_VERSION,
      // Vite's assets/, pyodide/<h>/ and webr/<h>/ hold their hashes in their names
      immutable: (file) => file.startsWith('assets/') || file.startsWith(path) || isEarlier(file) || (rPath !== undefined && file.startsWith(rPath)) || isDefaultSource(file),
      install: (file) => (!file.startsWith(PYODIDE_PATH) && !isWebR(file) && !isDefaultSource(file)) || (file.startsWith(path) && install(file.slice(path.length))),
      // An earlier release's files only once a workspace runs it, and the default sources' on first use where they're fetched then
      lazy: (file) => isWebR(file) || isEarlier(file) || (file.startsWith(path) && lazy(file.slice(path.length)))
        || (isDefaultSource(file) && archives.fetch === 'first-use'),
      // The browser fetches it itself, and checks it for updates, and the host serves the site's pages and files. The
      // releases' names are for the next release build.
      include: (file) => file !== SERVICE_WORKER_FILE && file !== RELEASES_FILE && file !== WEBR_RELEASES_FILE && !isSitePath(`/${file}`),
      pages: await sitePages(out),
      // Pyodide's own files, by their URLs, which name the pinned release: the core by its name, and the packages as the lock names them
      external: external.map((file): ReleaseFile => {
        const installed = install(file.name) || install(file.url);
        return { path: file.url, size: file.size, sha256: file.sha256, immutable: true, install: installed, ...(!installed && lazy(file.url) && { lazy: true }) };
      }),
      ...(pyodide?.fallback !== undefined && { fallbacks: { [pyodide.url]: pyodide.fallback } }),
    });
    // The build's scan read the files it wrote, but not sw.js or release.json
    const terms = scanTerms();
    const scanned = scanFolder(out, terms);
    failOnHits(out, scanned);
    const names = nameCount(terms);
    return {
      release,
      pyodidePath: path,
      ...(environmentRelease !== undefined && { environmentRelease }),
      earlierReleases: earlier,
      ...(rPath && { webrPath: rPath }),
      ...(webrRelease !== undefined && { webrRelease }),
      earlierWebRReleases: rEarlier,
      ...(pinned && { pyodideCdn: pinned }),
      compressed: await compressFolder(out, { quality }),
      scan: { files: scanned.files, terms: variableCount(terms), ...(names !== undefined && { names }) },
      reports,
      ...(account && { account }),
      ...(reports.sentryDsn && { sourceMaps: sourceMapsDir(out) }),
    };
  } finally {
    if (made !== undefined) {
      rmSync(made, { recursive: true, force: true });
    }
  }
}

/** sentry-cli, at this version, which npx runs only to upload a release's source maps. */
export const SENTRY_CLI = '@sentry/cli@3.8.0';

/** npx's arguments that upload `maps`, a release's source maps, to Sentry for `build`, where SENTRY_ORG and SENTRY_PROJECT say. */
export const sourceMapsUpload = (maps: string, build: string): string[] => ['--yes', SENTRY_CLI, 'sourcemaps', 'upload', '--release', build, maps];

/** What a person must set for the release build to upload its source maps, sentry-cli's own variables. */
const UPLOAD_VARIABLES = ['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT'];

const mib = (bytes: number) => `${(bytes / 2 ** 20).toFixed(2)} MiB`;

/** What each file is sent as: its .br's size, or its own when Brotli doesn't make it smaller. */
const sentSizes = (compressed: Compressed[]) => new Map(compressed.map((file) => [file.path, file.brotli ?? file.size]));

/**
 * The release's sizes, by part: as stored, and as sent with Brotli, but for Pyodide's own files from
 * jsDelivr, as stored. webR's files, and its host's worker script, are a part of their own,
 * as are the earlier environment releases' folders, Pyodide's and webR's.
 */
export function sizes({ release, pyodidePath: path, earlierReleases: earlier, earlierWebRReleases: rEarlier = {}, compressed }: ReleaseBuild) {
  const sent = sentSizes(compressed);
  const part = () => ({ files: 0, bytes: 0, sent: 0 });
  const parts = { app: part(), pyodideInstall: part(), pyodideLater: part(), pyodideLazy: part(), pyodideCdn: part(), webr: part(), pyodideEarlier: part() };
  const folders = [...Object.values(earlier), ...Object.values(rEarlier)];
  for (const file of release.files) {
    const into = isExternal(file.path) ? parts.pyodideCdn : folders.some((folder) => file.path.startsWith(folder)) ? parts.pyodideEarlier
      : isWebR(file.path) ? parts.webr : !file.path.startsWith(path) ? parts.app
      : file.install ? parts.pyodideInstall : file.lazy ? parts.pyodideLazy : parts.pyodideLater;
    into.files += 1;
    into.bytes += file.size;
    into.sent += sent.get(file.path) ?? file.size;
  }
  return parts;
}

/**
 * The release's budgets with Brotli, which test/pyodide/release.test.ts checks at
 * quality 5. The release's quality 11 compresses more, so it keeps within them too.
 */
export const BUDGETS = {
  /** The initial JavaScript: index.html's scripts and the modules it preloads. */
  initialJavaScript: 1.5e6,
  /**
   * A first visit to Python ready: index.html, the initial JavaScript and CSS, both
   * workers' scripts and Pyodide's install files. 16.25 MiB at quality 5, so what ships at
   * quality 11, 13.53 MiB then, stays under 14.4 MiB.
   */
  pythonFirstVisit: 16.25 * 2 ** 20,
  /**
   * The install set, every file a tab needs before the release works offline: the app's files and
   * Pyodide's install files, which a first visit doesn't wait for. 21.5 MiB at quality 5, so
   * what ships at quality 11, 18.21 MiB then, stays under 19.4 MiB.
   */
  installSet: 21.5 * 2 ** 20,
};

type BudgetName = keyof typeof BUDGETS;

/** The files `index.html` loads first, as paths in the release: its scripts, the modules it preloads, and its stylesheets. */
export function initialFiles(html: string, base = '/'): { scripts: string[]; styles: string[] } {
  const paths = (pattern: RegExp) =>
    [...html.matchAll(pattern)].map((match) => match[1]!).filter((path) => path.startsWith(base)).map((path) => path.slice(base.length));
  return {
    scripts: paths(/<(?:script type="module" crossorigin src|link rel="modulepreload" crossorigin href)="([^"]+\.js)"/g),
    styles: paths(/<link rel="stylesheet" crossorigin href="([^"]+\.css)"/g),
  };
}

/**
 * The first load's JavaScript at `/`: what initialJavaScript counts, index.html's scripts
 * and the modules it preloads, with Brotli at quality 11. A release with SENTRY_DSN keeps within it too, since Sentry's SDK loads
 * after the first load (src/error-reports.ts). test/first-load-budget.slow.test.ts checks it.
 */
export const FIRST_LOAD_JAVASCRIPT = 400 * 2 ** 10;

/** The first load's JavaScript in the build in `out`, whose index.html is `html`, with Brotli at quality 11. */
export function firstLoadJavaScript(out: string, html = readFileSync(join(out, 'index.html'), 'utf8'), base = '/'): BudgetSize {
  const { scripts } = initialFiles(html, base);
  const brotli = (file: string) => brotliCompressSync(readFileSync(join(out, file)), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  return { files: scripts, sent: scripts.reduce((total, file) => total + brotli(file), 0) };
}

/** The scripts of the monoserver's worker and of the Pyodide host's (src/workers.ts). */
export const WORKER_SCRIPT = /^assets\/(monoserver|pyodide)\.worker-[\w-]+\.js$/;

/** A budget's files, and what they're sent as with Brotli. */
interface BudgetSize {
  files: string[];
  sent: number;
}

/** What each budget counts, for the release whose `index.html` is `html`. */
export function budgetSizes({ release, pyodidePath: path, compressed }: ReleaseBuild, html: string, base = '/'): Record<BudgetName, BudgetSize> {
  const sent = sentSizes(compressed);
  const sentAs = (file: string) => {
    const bytes = sent.get(file);
    if (bytes === undefined) {
      throw new Error(`index.html loads ${file}, which the release doesn't have`);
    }
    return bytes;
  };
  const size = (files: string[]): BudgetSize => ({ files, sent: files.reduce((total, file) => total + sentAs(file), 0) });
  const { scripts, styles } = initialFiles(html, base);
  const workers = release.files.filter((file) => WORKER_SCRIPT.test(file.path)).map((file) => file.path);
  const pyodide = release.files.filter((file) => file.install && file.path.startsWith(path)).map((file) => file.path);
  // What the app's host sends: Pyodide's own files from jsDelivr aren't
  return {
    initialJavaScript: size(scripts),
    pythonFirstVisit: size(['index.html', ...scripts, ...styles, ...workers, ...pyodide]),
    installSet: size(release.files.filter((file) => file.install && !isExternal(file.path)).map((file) => file.path)),
  };
}

/** The default build: <version>+<12 hex of the commit>. */
export function defaultBuild(root = APP): string {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0 || !/^[0-9a-f]{40}/.test(git.stdout)) {
    throw new Error(`git can't name the commit, so give --build: ${git.stderr || git.error?.message}`);
  }
  return `${version}+${git.stdout.slice(0, 12)}`;
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/** A config that builds `pages` beside the app's index.html, each named by its path in the app's folder. */
function pagesConfig(pages: string[], root = APP): InlineConfig {
  if (pages.length === 0) {
    return {};
  }
  const input = Object.fromEntries([join(root, 'index.html'), ...pages].map((page) => [relative(root, page).replace(/\.html$/, ''), page]));
  return { build: { rolldownOptions: { input } } };
}

async function main(argv: string[], cwd: string) {
  const { values } = parseArgs({
    args: argv,
    options: {
      assets: { type: 'string' }, webr: { type: 'string' }, out: { type: 'string' }, build: { type: 'string' }, quality: { type: 'string' }, page: { type: 'string', multiple: true },
      'trusted-root': { type: 'string' }, previous: { type: 'string' },
    },
  });
  const quality = values.quality === undefined ? 11 : Number(values.quality);
  if (!Number.isInteger(quality) || quality < 0 || quality > 11) {
    throw new Error(USAGE);
  }
  let assets = PYODIDE_ASSETS;
  if (values.assets === undefined) {
    run('npm', ['run', 'fetch', '--workspace', '@microquant/bridge-core-pyodide']);
    run('npm', ['run', 'build:assets', '--workspace', '@microquant/pyodide-host']);
  } else {
    assets = resolve(cwd, values.assets);
  }
  let webr = WEBR_ASSETS;
  if (values.webr === undefined) {
    run('npm', ['run', 'build:assets', '--workspace', '@microquant/webr-host']);
  } else {
    webr = resolve(cwd, values.webr);
  }
  const out = values.out === undefined ? join(APP, 'dist') : resolve(cwd, values.out);
  const trustedRoot = values['trusted-root'] === undefined ? undefined : JSON.parse(readFileSync(resolve(cwd, values['trusted-root']), 'utf8')) as TrustedRoot;
  const built = await buildRelease({
    assets, webr, out, build: values.build ?? defaultBuild(), quality, vite: pagesConfig((values.page ?? []).map((page) => resolve(cwd, page))), ...(trustedRoot && { trustedRoot }),
    ...(values.previous !== undefined && { previous: resolve(cwd, values.previous) }),
  });
  const { app, pyodideInstall: start, pyodideLater: later, pyodideLazy: lazy, pyodideCdn: cdn, webr: r, pyodideEarlier: earlier } = sizes(built);
  const budgets = budgetSizes(built, readFileSync(join(out, 'index.html'), 'utf8'));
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
  console.log(`Python's first visit downloads ${mib(budgets.pythonFirstVisit.sent)}, of F6a's ${mib(BUDGETS.pythonFirstVisit)}: index.html, the initial JavaScript and CSS, the workers and what Pyodide needs to start.`);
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
    await main(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd());
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
