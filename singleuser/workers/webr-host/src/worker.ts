// The webR host's Web Worker entry: the window starts this module for the runtime
// `_root.lib/r`, in its own frame like the Pyodide hosts' (@microquant/pyodide-host's frame.ts), or
// as a module worker in `vite dev`, the first time the monoserver's pool asks for one, so a page
// that runs no R brick loads none of it. It passes the worker the port the monoserver calls it on
// with CONNECT. Start gives the URL of the assets to start webR from. In the frame, RELAY comes
// first, and the window fetches those files for the worker (relay.ts): the worker asks for the ones
// that start webR as soon as RELAY comes, and for R's libraries' file at Start, where Start's own
// R libraries don't replace every one the assets hold. Its global mqState() says what the host is doing and the
// files it waits for, for a test to say where a worker stalled.

import { useRelay, type RelayedFetch } from '@microquant/pyodide-host/relay';
import { HOST_FILES, type HostScope, loadInBrowser, STARTUP } from './browser.ts';
import { needsAssetsLibraries, serveConnections, webrHost } from './host.ts';

declare const self: DedicatedWorkerGlobalScope;

const relayed = useRelay(self, [...HOST_FILES, ...STARTUP]);

// The assets' libraries.json only where Start's R libraries leave one of the assets' in place
const host = webrHost({
  load: ({ assets, rLibraries }) => loadInBrowser(self as unknown as HostScope, assets, relayed(), needsAssetsLibraries(rLibraries)),
});
serveConnections(self, host);
Object.assign(self, {
  mqState: () => {
    const waiting = (self.fetch as Partial<RelayedFetch>).waiting?.() ?? [];
    return waiting.length === 0 ? host.state() : `${host.state()}, waiting for ${waiting.join(', ')}`;
  },
});
