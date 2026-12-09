// The app's Vite build: static files, with the monoserver and the Pyodide hosts in
// module workers, the Pyodide host's assets in pyodide/, the icons drawn offline, the
// third-party licences in licenses.txt, the sample dagboards' bundles in samples/, no
// enterprise module in any bundle, and no enterprise name in any file it writes.
// `vite dev` and `vite preview` send the headers that the host sends: cross-origin isolation and
// the CSP. The release build (build/release.ts) builds it with
// appConfig({ release }), which names the release's build and puts the assets in pyodide/<h>/,
// with a web manifest; `vite build` and `vite dev` have neither, and register no Service Worker.
// Both serve the outside widgets' frame, widget-frame.html, the Pyodide hosts' frame,
// pyodide-frame.html, and the hand-off page, handoff.html, each with its own CSP.
// APP_SITE_URL names the origin that the hand-off page takes a file from. A build whose environment names a Sentry DSN or a Plausible site sends error
// reports or counts page views, with their hosts in the CSP, and writes hidden source maps beside
// its folder (vite/reports.ts). The build has a second entry, the app in an AI client's
// frame, at fixed names under mcp-app/, and each chunk finds what it loads from its own URL, so a
// page on the client's origin loads them from the app's files. APP_DRIVES names the
// cloud drives the app offers, and with them the build has their sign-in page, drive-sign-in.html,
// with its own CSP (vite/drives.ts). index.html shows the branded loader from its first
// paint, as its splash (vite/brand-splash.ts). The browser tests' release verifies widget
// packages' provenance against their fake Sigstore's trusted root, which only they give;
// every other build verifies against Sigstore's own. A release built with PYODIDE_SOURCE=cdn takes
// Pyodide's own files from jsDelivr (vite/pyodide-source.ts): the window fetches them for the
// Pyodide hosts, checked against the hashes it pins, and the page's CSP names their folders.
// The webR host's assets go in webr/, or webr/<h>/ in the release (vite/webr-assets.ts), for
// R bricks, and a module worker of its own runs each webR host.
// The build puts the first visit's home into index.html, rendered by the app itself, so a new
// visitor sees it before the app's JavaScript has run (vite/prerender-home.ts).
// A build whose tree has the paid side, which is closed source, in pro/, takes its tables through
// `#paid` in place of the free build's, and resolves the paid side's contracts package from pro/
// too (vite/paid.ts).
// APP_FIREBASE_API_KEY and APP_FIREBASE_PROJECT_ID name the Firebase project that subscribers sign in
// to, and APP_ACCOUNT_SERVICE the account service (vite/account.ts): with them, Settings
// offers sign-in, and the page's CSP names their hosts. The build always has Google's sign-in
// page, account-sign-in.html, a second page with its own headers, and the only one but the app's
// lazy sign-in module whose code may hold Firebase's. APP_GITHUB_CLIENT_ID, APP_GITHUB_APP and
// APP_GITLAB_CLIENT_ID name the git hosts' one-click sign-ins (vite/git-sign-in.ts), and with
// them the build has their sign-in page, git-sign-in.html, the drives' page under a second name.
// A new workspace starts with the default sources that default-sources.json lists, git sources at
// the release tags it names, which the browser reads from their hosts (vite/default-sources.ts):
// they hold the app's libraries.
import { readFileSync } from 'node:fs';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import type { PinnedFiles } from '@microquant/pyodide-host/relay';
import react from '@vitejs/plugin-react';
import { defineConfig, type UserConfig } from 'vite';
import { accountSettings, accountSignInPage, type AccountSettings } from './vite/account.ts';
import { relayOrigin } from './vite/relay.ts';
import { ALIASES } from './vite/aliases.ts';
import { artifactScan } from './vite/artifact-scan.ts';
import { brandSplash } from './vite/brand-splash.ts';
import { defaultSamples, defaultSourcePins, defaultSourceTrees, fetchDefaultSources } from './vite/default-sources.ts';
import { docs } from './vite/docs.ts';
import { driveMode, driveSignInPage, type DriveMode } from './vite/drives.ts';
import { entryChunks } from './vite/entry-chunks.ts';
import { gitSignInPage, gitSignInSettings, type GitSignInSettings } from './vite/git-sign-in.ts';
import { DEFAULT_SITE_URL, handOffPage } from './vite/handoff-page.ts';
import { headers } from './vite/headers.ts';
import { jsonComments } from './vite/json-comments.ts';
import { licenses } from './vite/licenses.ts';
import { mcpApp } from './vite/mcp-app.ts';
import { noEnterpriseModules, REPO_ROOT } from './vite/no-enterprise-modules.ts';
import { paidAlias, paidContracts, paidContractsAlias, paidModule } from './vite/paid.ts';
import { PYODIDE_PATH, pyodideAssets } from './vite/pyodide-assets.ts';
import { pyodideFrame } from './vite/pyodide-frame.ts';
import { prerenderHome } from './vite/prerender-home.ts';
import { reportSettings, type ReportSettings } from './vite/reports.ts';
import { samples } from './vite/samples.ts';
import { sourceMaps } from './vite/source-maps.ts';
import { webManifestFile } from './vite/web-manifest.ts';
import { WEBR_PATH, webrAssets } from './vite/webr-assets.ts';
import { widgetFrame } from './vite/widget-frame.ts';

// The version the About dialog shows outside the release build, as studio's build defines it
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** What the release build tells the app. */
export interface AppRelease {
  /** `<version>+<12 hex commit>`, which About shows and the samples' bundles name. */
  build: string;
  /** The workspace store's schema version, SCHEMA_VERSION. */
  schema: number;
  /** Where the Pyodide host's assets go, under the base: pyodide/<h>/. */
  pyodidePath: string;
  /**
   * Where each environment release's assets are, under the base, by the release's name: this
   * one's, pyodide/<h>/, and each earlier one's that the host keeps. Default: none.
   */
  pyodideReleases?: Record<string, string>;
  /**
   * Pyodide's own files outside the app, in a release built with PYODIDE_SOURCE=cdn: their
   * folder, a fallback, and the SHA-256 the release pins for each, by name. Default: none, so
   * they're in the assets.
   */
  pyodideCdn?: PinnedFiles;
  /** Where the webR host's assets go, under the base: webr/<h>/. Default: webr/. */
  webrPath?: string;
  /**
   * Where each environment release's webR assets are, under the base, by the release's name:
   * this one's, webr/<h>/, and each earlier one's that the host keeps. Default: none.
   */
  webrReleases?: Record<string, string>;
}

interface AppOptions {
  /** The Pyodide host's assets. Default: its dist/. */
  assets?: string;
  /**
   * The assets whose wheels licenses.txt credits: the ones a release's assets were made from where
   * Pyodide's own files come from jsDelivr, which are the same packages. Default: `assets`.
   */
  creditedAssets?: string;
  /** The webR host's assets. Default: its dist/. */
  webr?: string;
  /** The release build's. Default: none, for `vite build` and `vite dev`. */
  release?: AppRelease;
  /** Where error reports go and what page views count for. Default: SENTRY_DSN's and PLAUSIBLE_DOMAIN's, or neither. */
  reports?: ReportSettings;
  /** The site whose page hands off to the app, ending in `/` (vite/handoff-page.ts). Default: APP_SITE_URL, or https://dagboard.ai/. */
  site?: string;
  /** The cloud drives the app offers. Default: APP_DRIVES's, or none. */
  drives?: DriveMode;
  /** Subscribers' accounts. Default: APP_FIREBASE_API_KEY's and APP_FIREBASE_PROJECT_ID's, or none. */
  account?: AccountSettings;
  /** The git hosts' one-click sign-ins. Default: APP_GITHUB_CLIENT_ID's, APP_GITHUB_APP's and APP_GITLAB_CLIENT_ID's, or none. */
  git?: GitSignInSettings;
  /** dagboard.ai's hosted relay's origin, or null for none. Default: APP_RELAY's, or relay.dagboard.ai. */
  relay?: string | null;
  /**
   * The trusted root widget packages' provenance is verified against: only the browser
   * tests' release has one, their fake Sigstore's. Default: none, so Sigstore's public-good instance's.
   */
  trustedRoot?: TrustedRoot;
  /**
   * The module that `#paid` takes, the paid side's (vite/paid.ts), or null for the free build's.
   * Default: the paid side's where the tree has it.
   */
  paid?: string | null;
  /**
   * The folder of the paid side's contracts package, which the paid module imports, or null for
   * none (vite/paid.ts). Default: pro/contracts where the tree has it.
   */
  paidContracts?: string | null;
}

/** The app's config, which `vite build` and `vite dev` take with no options. */
export function appConfig({
  assets, creditedAssets = assets, webr, release, reports = reportSettings(), site = process.env.APP_SITE_URL || DEFAULT_SITE_URL, drives = driveMode(), account = accountSettings(),
  git = gitSignInSettings(process.env, account), relay = relayOrigin(), trustedRoot, paid = paidModule(), paidContracts: contracts = paidContracts(),
}: AppOptions = {}): UserConfig {
  const pyodidePath = release?.pyodidePath ?? PYODIDE_PATH;
  const webrPath = release?.webrPath ?? WEBR_PATH;
  // The samples the pages show: the samples' default source's
  const samplesSource = defaultSamples();
  // The workers' bundles add their packages to the app's licenses.txt, and webR's assets theirs
  const thirdParty = licenses({ assets: creditedAssets, ...(webr !== undefined && { webr }), samples: samplesSource.samples });
  return {
    // Where the app is served from: dagboard.ai/, the domain's root. The router's basepath,
    // the Service Worker's scope and the manifest follow it, so serving it from a folder, such as
    // example.com/app/, changes only this.
    base: '/',
    define: {
      __APP_VERSION__: JSON.stringify(release?.build ?? version),
      // In src/release.tsx and the monoserver's worker
      __RELEASE__: JSON.stringify(release ? { build: release.build, schema: release.schema } : null),
      __PYODIDE_PATH__: JSON.stringify(pyodidePath),
      // In src/pyodide-assets.ts, for the monoserver's worker
      __PYODIDE_RELEASES__: JSON.stringify(release?.pyodideReleases ?? {}),
      // In src/webr-assets.ts
      __WEBR_PATH__: JSON.stringify(webrPath),
      // In src/webr-assets.ts, for the monoserver's worker
      __WEBR_RELEASES__: JSON.stringify(release?.webrReleases ?? {}),
      // In src/workers.ts
      __PYODIDE_CDN__: JSON.stringify(release?.pyodideCdn ?? null),
      // In src/main.tsx
      __SENTRY_DSN__: JSON.stringify(reports.sentryDsn ?? null),
      __PLAUSIBLE_DOMAIN__: JSON.stringify(reports.plausibleDomain ?? null),
      // In src/drives.ts, from the window and the monoserver's worker
      __DRIVES__: JSON.stringify(drives ?? null),
      // In src/account/ and src/account-sign-in/
      __ACCOUNT__: JSON.stringify(account ?? null),
      // In src/local-ai/relay-origin.ts
      __RELAY__: JSON.stringify(relay),
      // In src/git-sign-in.ts
      __GIT_SIGN_IN__: JSON.stringify(git ?? null),
      // In src/monoserver.worker.ts
      __PROVENANCE_TRUSTED_ROOT__: JSON.stringify(trustedRoot ?? null),
      // In src/default-sources.ts, for the monoserver's worker
      __DEFAULT_SOURCES__: JSON.stringify(defaultSourcePins()),
      // In src/monoserver.worker.ts alone, so the pages' bundles don't carry them
      __DEFAULT_SOURCE_TREES__: JSON.stringify(defaultSourceTrees()),
    },
    plugins: [
      headers(reports, release?.pyodideCdn, account),
      react(),
      jsonComments(),
      brandSplash(),
      docs(),
      // Firebase's sign-in, in the lazy sign-in module and the sign-in page only
      noEnterpriseModules(REPO_ROOT, { firebaseAuth: true }),
      // The first visit's home in index.html, before the artifact scan reads it
      prerenderHome(),
      // After the other plugins have written their files, the workers' and the host's assets among them
      artifactScan(),
      pyodideAssets(assets, { path: pyodidePath }),
      webrAssets(webr, { path: webrPath }),
      thirdParty.app,
      samples({ build: release?.build ?? version, source: samplesSource }),
      widgetFrame(),
      pyodideFrame(),
      mcpApp(),
      accountSignInPage(),
      handOffPage({ site }),
      ...(drives ? [driveSignInPage()] : []),
      ...(git ? [gitSignInPage()] : []),
      ...(release ? [webManifestFile()] : []),
      // Only error reports need them, and they cost the build time and memory
      ...(reports.sentryDsn ? [sourceMaps()] : []),
    ],
    resolve: { alias: [...ALIASES, ...paidAlias(paid), ...paidContractsAlias(contracts)] },
    // Pyodide's loader finds its own files from the assets URL that Start gives, and isn't prebundled
    optimizeDeps: { exclude: ['pyodide'] },
    worker: {
      // The monoserver, the Pyodide hosts and the webR hosts run as module workers
      format: 'es',
      plugins: () => [jsonComments(), noEnterpriseModules(), thirdParty.worker()],
    },
    build: {
      target: 'es2022',
      // What each entry imports statically in a chunk of its own, as Rollup split it
      rolldownOptions: { output: { codeSplitting: { groups: [entryChunks()] } } },
    },
    experimental: {
      // In the scripts, URLs relative to the chunk, which the preload helper and the workers' URLs
      // resolve against import.meta.url; the page's own stay under the base
      renderBuiltUrl: (_file, { hostType }) => (hostType === 'js' ? { relative: true } : undefined),
    },
  };
}

// The releases default-sources.json pins are fetched first, whose archives the samples' picture may
// come from: nothing is fetched for an entry that names no archive, or for an archive already fetched
export default defineConfig(async () => {
  await fetchDefaultSources();
  return appConfig();
});
