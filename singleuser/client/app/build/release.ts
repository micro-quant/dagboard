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
// libraries/ are lazy, out of the install set and the background (fromArchives). The app's
// samples/ and the site's gallery then hold the samples' default source's samples.
//
// Its parts are in release/ beside it: app.ts, the app's folder, the default build name and the
// commands the build runs; folders.ts, the runtimes' folders pyodide/<h>/ and webr/<h>/ and the
// earlier environment releases' folders a release keeps; files.ts, which runtime files a window
// installs, fetches lazily or takes from the default sources' archives; sizes.ts, the sizes and
// budgets; and report.ts, what the build prints and the source maps' upload. buildRelease(), here,
// puts them together, and every name they export is exported here too.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import { SCHEMA_VERSION } from '@microquant/monoserver/store/database';
import { cdnAssets, type CdnOptions, type ExternalFile } from '@microquant/pyodide-host/cdn';
import type { PinnedFiles } from '@microquant/pyodide-host/relay';
import type { Release, ReleaseFile } from '@microquant/release';
import { compressFolder, listFiles, serviceWorkerScript, writeRelease, type Compressed } from '@microquant/release/build';
import { build as viteBuild, mergeConfig, type InlineConfig } from 'vite';
import { siteConfig } from '../../../site/vite.config.ts';
import { isSitePath } from '../../../site/vite/pages.ts';
import { appConfig } from '../vite.config.ts';
import { failOnHits, nameCount, scanFolder, scanTerms, variableCount } from '../vite/artifact-scan.ts';
import { defaultSamples, defaultSourcesLibraries, defaultSourcesOn, fetchDefaultSources, readDefaultSources } from '../vite/default-sources.ts';
import { PYODIDE_ASSETS, PYODIDE_PATH } from '../vite/pyodide-assets.ts';
import { WEBR_ASSETS } from '../vite/webr-assets.ts';
import { MANIFEST as WEBR_MANIFEST } from '@microquant/webr-host/plan';
import { pyodideCdn, type PyodideCdn } from '../vite/pyodide-source.ts';
import { reportSettings, type ReportSettings } from '../vite/reports.ts';
import { accountSettings, type AccountSettings } from '../vite/account.ts';
import { sourceMapsDir } from '../vite/source-maps.ts';
import { APP, defaultBuild, run } from './release/app.ts';
import { earlierReleases, earlierWebRReleases, environmentReleaseOf, pyodidePath, RELEASES_FILE, webrPath, webrReleaseOf, WEBR_RELEASES_FILE } from './release/folders.ts';
import { fromArchives, isWebR, pyodideInstall, pyodideLazy } from './release/files.ts';
import { report } from './release/report.ts';

export { APP, defaultBuild } from './release/app.ts';
export { earlierReleases, earlierWebRReleases, pyodidePath, RELEASES_FILE, webrPath, WEBR_RELEASES_FILE } from './release/folders.ts';
export { fromArchives, isWebR, lockFiles, PYODIDE_START, pyodideInstall, pyodideLazy, WEBR_WORKER_SCRIPT } from './release/files.ts';
export { BUDGETS, budgetSizes, FIRST_LOAD_JAVASCRIPT, firstLoadJavaScript, initialFiles, sizes, WORKER_SCRIPT } from './release/sizes.ts';
export { SENTRY_CLI, sourceMapsUpload } from './release/report.ts';

/** The Service Worker's file, at the base. */
const SERVICE_WORKER_FILE = 'sw.js';

const USAGE = 'Usage: npm run build:release --workspace @microquant/app [-- --assets <dir>] [--webr <dir>] [--out <dir>] [--build <build>] [--quality <0-11>] [--page <file.html>]... [--trusted-root <file.json>] [--previous <dir>]';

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
    // The releases default-sources.json pins, whose archives the libraries, the libraries' list
    // and the config read: nothing is fetched for an entry built from the tree
    await fetchDefaultSources();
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
      // Its gallery shows the samples the app's pages show: with the default sources, the samples' default source's
      await viteBuild({ ...siteConfig({ outDir: out, ...(defaultSources && { samples: defaultSamples().samples }) }), configFile: false, logLevel: 'warn' });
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
  report(built, out, quality);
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