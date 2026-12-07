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
// dagboard that names a library brick the workspace lacks is told how to get newer libraries: the
// default sources, which hold them, take a newer release from Settings. A workspace whose lock pins
// an earlier environment release runs it from the folders the release build keeps it in, Python's
// and R's. The build gives the monoserver the default sources' repos and release tags, which a new
// workspace starts with as git sources, with the listing of each repo's tree at its tag, so a new
// workspace asks GitHub's API for none of them. The user's own bricks get the variables this
// browser keeps, apart from the workspace (environment/variables.ts), and its secrets'
// placeholders, never their values (environment/secrets.ts).
import type { TrustedRoot } from '@microquant/contracts/provenance';
import type { ListedDefaultSource } from '@microquant/monoserver/sources';
import { startMonoserver } from '@microquant/monoserver/worker';
import { accountServiceOf } from './account/service-origin.ts';
import { appBaseUrl } from './app-origin.ts';
import { defaultSourcePins } from './default-sources.ts';
import { driveRoots } from './drive-apis.ts';
import { SecretStore } from './environment/secrets.ts';
import { VariableStore, type Variable } from './environment/variables.ts';
import { pyodideAssets, pyodideReleases } from './pyodide-assets.ts';
import { webrAssets, webrReleases } from './webr-assets.ts';

declare const self: DedicatedWorkerGlobalScope;
/** The browser tests' trusted root, in their release only, or null (vite.config.ts). */
declare const __PROVENANCE_TRUSTED_ROOT__: TrustedRoot | null;
/** Subscribers' accounts, or null where the build offers no sign-in, which Vite defines (vite/account.ts). */
declare const __ACCOUNT__: { service: string; fake?: true } | null;
/** The listings of the default sources' trees at the tags they pin, by name, which Vite defines here alone (vite/default-sources.ts). */
declare const __DEFAULT_SOURCE_TREES__: Record<string, NonNullable<ListedDefaultSource['tree']>>;

const pins: ListedDefaultSource[] = defaultSourcePins().map((pin) => {
  const tree = __DEFAULT_SOURCE_TREES__[pin.name];
  return tree === undefined ? pin : { ...pin, tree };
});
// From the app's base, not the worker's location, which is a blob: URL in an AI client's frame
const drives = __ACCOUNT__ === null ? driveRoots(appBaseUrl()) : { ...driveRoots(appBaseUrl()), account: accountServiceOf(__ACCOUNT__) };
// The variables the user keeps in this browser, apart from the workspace, and each secret's
// placeholder in place of its value, read as each brick runs. A secret goes before a variable of its
// name. Where the browser's storage fails, the bricks run without them, and the console says why
const variables = new VariableStore();
const secrets = new SecretStore();
const readOr = async <T>(what: string, read: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await read();
  } catch (err) {
    console.warn(`[environment] couldn't read this browser's ${what}:`, err);
    return [];
  }
};
async function env(): Promise<Variable[]> {
  const placeholders = (await readOr('secrets', () => secrets.list())).map(({ name, placeholder }) => ({ name, value: placeholder }));
  const named = new Set(placeholders.map(({ name }) => name));
  return [...(await readOr('variables', () => variables.list())).filter(({ name }) => !named.has(name)), ...placeholders];
}
startMonoserver(self, {
  assets: pyodideAssets(appBaseUrl()),
  releases: pyodideReleases(appBaseUrl()),
  rAssets: webrAssets(appBaseUrl()),
  rReleases: webrReleases(appBaseUrl()),
  ...(!import.meta.env.DEV && { interrupts: 'call' }),
  ...(__PROVENANCE_TRUSTED_ROOT__ !== null && { trustedRoot: __PROVENANCE_TRUSTED_ROOT__ }),
  ...(drives && { drives }),
  defaultSources: pins,
  env,
  missingBrickHint: 'A newer release of its library may have it: check for updates in Settings, Sources.',
});
