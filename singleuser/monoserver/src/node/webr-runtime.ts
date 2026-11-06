// A webR host for the R pool under Node (pyodide-monoserver.ts), as the window's end sees a
// Web Worker. The host runs in the caller's thread, and webR runs R in a worker thread of its own,
// from @microquant/r-bridge's .webr/, which its npm run fetch puts there: R_ASSETS, which the
// pool gives with Start. The R bridge's code comes from that package too, and R's brick libraries
// from the default library's folder, as the webR host's assets hold them, unless Start gives its
// own of the same names, and R's recommended packages from the webR host's build cache, which
// Start downloads the first time.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONNECT, serve, type Endpoint } from '@microquant/contracts/rpc';
import type { WindowWorker } from '@microquant/contracts/runtime-worker';
import { readBridgeSource, startWebR, WEBR_DIR, type NodeWebR } from '@microquant/r-bridge/node';
import { releasedRLibraries } from '@microquant/pyodide-host/library';
import { webrHost, type WebRSession } from '@microquant/webr-host';
import { packageAssets } from '@microquant/webr-host/packages';

/** webR's package, as the R pool's assets. */
export const R_ASSETS = pathToFileURL(WEBR_DIR.endsWith('/') ? WEBR_DIR : `${WEBR_DIR}/`).href;

/** A webR host, which starts webR when the pool starts it, and stops it when terminated. */
export function webrWorker(): WindowWorker {
  let webR: NodeWebR | undefined;
  let terminated = false;
  const stops: (() => void)[] = [];
  const host = webrHost({
    load: async ({ assets }) => {
      webR = await startWebR({ webrDir: fileURLToPath(assets) });
      if (terminated) {
        webR.close();
      }
      return { webR: webR as unknown as WebRSession, bridge: readBridgeSource(), libraries: releasedRLibraries(), packages: packageAssets() };
    },
  });
  return {
    postMessage: (message, [port]) => {
      if (message === CONNECT && port !== undefined) {
        stops.push(serve(port as Endpoint, host));
      }
    },
    terminate: () => {
      terminated = true;
      stops.splice(0).forEach((stop) => stop());
      webR?.close();
    },
    addEventListener: () => {},
  };
}
