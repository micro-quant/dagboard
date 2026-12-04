// The app's workers: the monoserver in a module worker, and the runtime workers that the
// monoserver's pool asks the window for, by runtime: Pyodide hosts, which run the bricks,
// in a frame in an opaque origin, so they can't reach the workspace (src/pyodide-frame.ts).
// Vite bundles each worker file with what it imports. `vite dev` doesn't
// bundle the hosts' script, which the frame runs from its text, so there they start as module
// workers in the app's origin. The window can start the first Pyodide host before the pool asks,
// and have it start Pyodide at once: the pool's first ask then gets it. WebKit doesn't,
// which held up the page for no gain. In an AI client's frame, the page is on another
// origin than the app's files, so the monoserver's worker starts from a blob: URL, and the hosts'
// frame is a blob: document that the `sandbox` attribute puts in an opaque origin (foreign-page.ts).
// When the site's server doesn't send the frame's headers, so no brick can run,
// the window says so once (hosting-notice.tsx), and when the app's server doesn't answer for a
// host's file that the Service Worker hasn't kept, it says that, with a way to reset (unreachable-notice.tsx). A release that takes Pyodide's own files from
// jsDelivr has the window fetch those for the hosts too, checked against the hashes it pins.
// R bricks run in webR hosts, in a second frame like the first, or module workers in `vite
// dev`, which the window starts only when the monoserver's R pool asks for the first, so a page that
// runs no R brick loads no webR file. webR needs cross-origin isolation, which an AI client's frame
// lacks, so R bricks don't run there. A host starts from the assets the monoserver's pool names,
// which may be an earlier release's folder under pyodide/ or webr/, for a workspace pinned to it.
// A Pyodide host that runs the user's own bricks may send requests that carry a secret's
// placeholder, which the frame sends with the values the window puts in (environment/egress-window.ts).
// Both run on WebAssembly, so a browser that runs none, as in Safari's Lockdown Mode, gets no host:
// each call fails with what's missing, and the window says so once (webassembly-notice.tsx).
import { refOfRoute } from '@microquant/contracts/names';
import type { SpawnOptions, WindowWorker } from '@microquant/contracts/runtime-worker';
import { PRESTART, PYODIDE_LOADED, type Prestart } from '@microquant/pyodide-host/assets';
import { FRAME_DOCUMENT, FRAME_FILE, FRAME_POLICY } from '@microquant/pyodide-host/frame-document';
import { APP_BASE, appBaseUrl, FOREIGN_PAGE } from './app-origin.ts';
import { frameDocumentUrl, moduleWorker } from './foreign-page.ts';
import { showHostingNotice } from './hosting-notice.tsx';
import MONOSERVER_WORKER from './monoserver.worker.ts?worker&url';
import { pyodideAssets, pyodideFolders } from './pyodide-assets.ts';
import { framedHosts, type FramedWorker } from './pyodide-frame.ts';
import PYODIDE_WORKER from './pyodide.worker.ts?worker&url';
import { showUnreachableNotice } from './unreachable-notice.tsx';
import { NO_WEBASSEMBLY, showWebAssemblyNotice } from './webassembly-notice.tsx';
import { webrAssets, webrFolders } from './webr-assets.ts';
import WEBR_WORKER from './webr.worker.ts?worker&url';

/** Pyodide's runtime, as the monoserver names it (`_root.lib/pyodide`), for which it asks for Pyodide hosts. */
export const PYODIDE_RUNTIME = '_root.lib/pyodide';

/** webR's R runtime, as the monoserver names it (`_root.lib/r`), for which it asks for webR hosts. */
export const R_RUNTIME = '_root.lib/r';

/**
 * Whether this browser runs WebAssembly, which Pyodide and webR are built on. Safari's Lockdown
 * Mode, and some browsers' strictest security settings, turn it off.
 */
export const runsWebAssembly = (): boolean => typeof globalThis.WebAssembly === 'object' && globalThis.WebAssembly !== null;

// No host can start without WebAssembly, so none does: the pool's call fails with what's
// missing, rather than with the ReferenceError of each host that tried, and the window says so
function noWebAssembly(): never {
  showWebAssemblyNotice().catch((err: unknown) => console.warn('[webassembly] showing the notice:', err));
  throw new Error(NO_WEBASSEMBLY);
}

// A host's file that the Service Worker hasn't kept got no response from the app's server
function onUnreachable(): void {
  showUnreachableNotice().catch((err: unknown) => console.warn('[unreachable] showing the notice:', err));
}

/** Whether the Pyodide hosts run in the frame: everywhere but in `vite dev`. The monoserver's worker interrupts them as it says. */
const FRAMED = !import.meta.env.DEV;

/** Starts the monoserver. */
export const startMonoserverWorker = (): Worker => moduleWorker(new URL(MONOSERVER_WORKER, appBaseUrl()).href, { name: 'monoserver' });

let loaded = (): void => {};

/** Resolves once a Pyodide host that this window started has loaded Pyodide. */
export const pyodideLoaded = new Promise<void>((resolve) => {
  loaded = resolve;
});

/**
 * The Pyodide hosts' frame: `<base>pyodide-frame.html`, which its header sandboxes, or on a foreign
 * page its document in a blob: URL, which the `sandbox` attribute does. The frame's check opens it
 * too (mcp-app/support.ts).
 */
export const hostsFrame = (): { frame: string; sandboxed: boolean } => ({
  frame: FOREIGN_PAGE ? frameDocumentUrl(FRAME_DOCUMENT, FRAME_POLICY) : new URL(`${APP_BASE}${FRAME_FILE}`, globalThis.location?.href).href,
  sandboxed: FOREIGN_PAGE,
});

const startFramed = FRAMED
  ? framedHosts({
    ...hostsFrame(),
    script: new URL(PYODIDE_WORKER, appBaseUrl()).href,
    assets: pyodideAssets(appBaseUrl()),
    folders: pyodideFolders(appBaseUrl()),
    ...(__PYODIDE_CDN__ !== null && { pinned: __PYODIDE_CDN__ }),
    onLoaded: () => loaded(),
    onHeadersMissing: () => {
      showHostingNotice().catch((err: unknown) => console.warn('[hosting] showing the notice:', err));
    },
    onUnreachable,
    eager: true,
    egress: async (request) => (await import('./environment/egress-window.ts')).resolveForBrick(request),
  })
  : undefined;

// A host from `assets`, the app's own by default
function startPyodideHost(assets?: string): WindowWorker | FramedWorker {
  if (startFramed !== undefined) {
    return startFramed(assets);
  }
  if (assets !== undefined && assets !== pyodideAssets(appBaseUrl())) {
    // In `vite dev`, the hosts start in the app's origin, from its one release of the assets
    throw new Error(`${assets} isn't the app's Pyodide assets`);
  }
  const worker = moduleWorker(new URL(PYODIDE_WORKER, appBaseUrl()).href, { name: 'pyodide' });
  worker.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.data === PYODIDE_LOADED) {
      loaded();
    }
  });
  return worker;
}

// The webR hosts' frame opens when the first one starts, never before
const startFramedR = FRAMED
  ? framedHosts({
    ...hostsFrame(), script: new URL(WEBR_WORKER, appBaseUrl()).href, assets: webrAssets(appBaseUrl()), folders: webrFolders(appBaseUrl()), title: 'webR hosts', onUnreachable,
  })
  : undefined;

// A webR host from `assets`, the app's own by default
function startWebRHost(assets?: string): WindowWorker {
  if (startFramedR !== undefined) {
    return startFramedR(assets);
  }
  if (assets !== undefined && assets !== webrAssets(appBaseUrl())) {
    // In `vite dev`, the hosts start in the app's origin, from its one release of the assets
    throw new Error(`${assets} isn't the app's webR assets`);
  }
  return moduleWorker(new URL(WEBR_WORKER, appBaseUrl()).href, { name: 'webr' });
}

// The Pyodide host that prestartPyodide started, until the pool asks for one
let prestarted: WindowWorker | FramedWorker | undefined;

/**
 * Starts a Pyodide host now, which starts Pyodide from `assets` at once, rather than when the
 * monoserver's pool first asks for one, which then gets it. `assets` must be the pool's.
 */
export function prestartPyodide(assets: string): void {
  if (prestarted === undefined && runsWebAssembly()) {
    prestarted = startPyodideHost();
    prestarted.postMessage({ kind: PRESTART, assets } satisfies Prestart, []);
  }
}

/**
 * Whether a prestart pays in the browser of `nav`: not in WebKit, where Pyodide's start held up a
 * repeat visit's first render by about 0.9 s, on two cores, and Python was ready no sooner.
 */
export const prestartPays = (nav: Pick<Navigator, 'vendor'>): boolean => nav.vendor !== 'Apple Computer, Inc.';

/**
 * Whether the page at `path`, under the base, runs bricks once it opens: a dagboard's, which
 * computes, a brick's, whose editor reads its code in Pyodide, or a sample's, which opens its
 * dagboard, at their routes or the earlier paths that redirect to them.
 */
export const runsBricks = (path: string): boolean =>
  refOfRoute(path.replace(/\/$/, '')) !== undefined || /^(dashboards\/[^/]+\/[^/]+|functions\/.+|samples\/[^/]+)\/?$/.test(path);

/** Starts a runtime worker for each runtime, as backend-worker's connectWorker takes them. */
export const RUNTIMES = {
  [PYODIDE_RUNTIME]: ({ assets, egress = false }: SpawnOptions = {}): WindowWorker => {
    if (!runsWebAssembly()) {
      noWebAssembly();
    }
    // The prestarted host started from the app's own assets
    let worker: WindowWorker | FramedWorker;
    if (assets !== undefined && assets !== pyodideAssets(appBaseUrl())) {
      worker = startPyodideHost(assets);
    } else {
      worker = prestarted ?? startPyodideHost();
      prestarted = undefined;
    }
    // A host in the frame says on CONNECT whether it runs the user's own bricks, so the prestarted one can too
    if ('egress' in worker) {
      worker.egress = egress;
    }
    return worker;
  },
  [R_RUNTIME]: ({ assets }: SpawnOptions = {}): WindowWorker => (runsWebAssembly() ? startWebRHost(assets) : noWebAssembly()),
};
