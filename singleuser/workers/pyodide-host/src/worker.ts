// The Pyodide host's Web Worker entry: the window starts this module for the runtime
// `_root.lib/pyodide`, in the app's frame (frame.ts) or as a module worker, and passes it the port
// the monoserver calls it on with CONNECT (@microquant/contracts/runtime-worker). Start gives the
// URL of the assets to load Pyodide from. In the frame, RELAY comes first, and the window fetches
// those files for the worker (relay.ts), Pyodide's own module included, which it imports from a
// blob: URL, or a data: URL where RELAY says so: the worker asks for the files that start Pyodide as
// soon as RELAY comes, as Pyodide's loader fetches them while its module loads. Once Pyodide has
// loaded, it posts PYODIDE_LOADED to what started it, as the app waits for that before its
// release's background downloads. Its global mqState() says what the host is doing and the
// files it waits for, for a test to say where a worker stalled. Where RELAY names another
// folder for Pyodide's own files, such as jsDelivr's, Pyodide's module, WebAssembly and
// standard library come from there, through the window, and the rest from the assets. A relayed
// worker waits for those files before it starts Pyodide, whose loader gives up on a WebAssembly it
// can't fetch without failing, so a file the window refuses, such as one that isn't the file the
// release pins, fails Start with why. Its WebAssembly's compile and instantiate are bounded, since
// one of WebKit's can stall Start for good (wasm.ts). A host that the frame gives EGRESS sends the
// requests that carry a secret's placeholder through the frame, which puts the values in (egress.ts).

import { loadPyodide } from 'pyodide';
import { loadFromAssets, PYODIDE_LOADED, type CreatePyodideModule } from './assets.ts';
import { useEgress } from './egress.ts';
import { pyodideHost, serveConnections } from './host.ts';
import { importScript, useRelay, type RelayedFetch } from './relay.ts';
import { boundWebAssembly } from './wasm.ts';

// Pyodide's own files that start it, which a relayed worker asks for at once
const CORE = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'];

declare const self: DedicatedWorkerGlobalScope;

const stalled = boundWebAssembly();

const relayed = useRelay(self, ['pyodide-lock.json'], CORE);

// A host that runs the user's own bricks sends their requests that carry a secret's placeholder through the frame
useEgress(self);

const host = pyodideHost({
  failed: stalled,
  load: async ({ assets }) => {
    const relay = relayed();
    const core = relay?.core ?? assets;
    // Pyodide's loader takes the module's createPyodideModule in place of importing it
    if (relay !== undefined) {
      await Promise.all(CORE.map((name) => (self.fetch as RelayedFetch).settled(`${core}${name}`)));
    }
    const asm = relay === undefined ? undefined : await importScript(`${core}pyodide.asm.mjs`, self.fetch, relay.scripts);
    const py = await loadFromAssets(loadPyodide, assets, core, asm?.default as CreatePyodideModule | undefined, `${core}python_stdlib.zip`);
    self.postMessage(PYODIDE_LOADED);
    return py;
  },
});
serveConnections(self, host);
Object.assign(self, {
  mqState: () => {
    const waiting = (self.fetch as Partial<RelayedFetch>).waiting?.() ?? [];
    return waiting.length === 0 ? host.state() : `${host.state()}, waiting for ${waiting.join(', ')}`;
  },
});
