// The monoserver's module worker: workers.ts starts this file, which Vite bundles with
// what the monoserver imports. Its bricks run in Pyodide hosts from the assets that the build
// puts in <base>pyodide/, or pyodide/<h>/ in the release build (vite/pyodide-assets.ts), which
// also hold the libraries' files, and its R bricks in webR hosts from <base>webr/, or webr/<h>/
// (vite/webr-assets.ts). The hosts run in the window's frame, another origin, which no
// interrupt buffer of the monoserver's can reach, so the pool interrupts them with a call;
// in `vite dev` they run in the app's origin, with buffers. Widget packages' provenance is verified
// against Sigstore's trusted root, or the browser tests' fake one in their release. A build
// that offers cloud drives can keep the workspace in a folder in one (drive-apis.ts), and one
// that offers accounts in the subscriber's account, on the account service. A
// dagboard that names a library brick the assets lack is told how to get newer libraries: a
// release gets them with a newer release, which the app offers to reload to (release.tsx), and a
// local build or `vite dev` by building the assets again. A workspace whose lock pins an earlier
// environment release runs it from the folders the release build keeps it in, Python's and
// R's. A build with default sources gives the monoserver their repos and release tags, which a
// new workspace starts with as git sources.
import type { TrustedRoot } from '@microquant/contracts/provenance';
import { startMonoserver } from '@microquant/monoserver/worker';
import { accountServiceOf } from './account/service-origin.ts';
import { appBaseUrl } from './app-origin.ts';
import { defaultSourcePins } from './default-sources.ts';
import { driveRoots } from './drive-apis.ts';
import { pyodideAssets, pyodideReleases } from './pyodide-assets.ts';
import { webrAssets, webrReleases } from './webr-assets.ts';

declare const self: DedicatedWorkerGlobalScope;
/** The browser tests' trusted root, in their release only, or null (vite.config.ts). */
declare const __PROVENANCE_TRUSTED_ROOT__: TrustedRoot | null;
/** The release this is, in the release build, or null, which Vite defines (vite.config.ts). */
declare const __RELEASE__: { build: string; schema: number } | null;
/** Subscribers' accounts, or null where the build offers no sign-in, which Vite defines (vite/account.ts). */
declare const __ACCOUNT__: { service: string; fake?: true } | null;

const pins = defaultSourcePins();
// From the app's base, not the worker's location, which is a blob: URL in an AI client's frame
const drives = __ACCOUNT__ === null ? driveRoots(appBaseUrl()) : { ...driveRoots(appBaseUrl()), account: accountServiceOf(__ACCOUNT__) };
startMonoserver(self, {
  assets: pyodideAssets(appBaseUrl()),
  releases: pyodideReleases(appBaseUrl()),
  rAssets: webrAssets(appBaseUrl()),
  rReleases: webrReleases(appBaseUrl()),
  ...(!import.meta.env.DEV && { interrupts: 'call' }),
  ...(__PROVENANCE_TRUSTED_ROOT__ !== null && { trustedRoot: __PROVENANCE_TRUSTED_ROOT__ }),
  ...(drives && { drives }),
  ...(pins !== undefined && { defaultSources: pins }),
  missingBrickHint: __RELEASE__ === null
    ? 'Build the Python assets again with `npm run su -- --rebuild-assets`, then reload.'
    : 'A newer release of the app has it: reload when the app offers one.',
});
