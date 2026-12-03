# The runtime workers

The workers that run bricks in the browser, one brick at a time each, as two workspace packages.
Each serves the runtime worker methods of `@microquant/contracts/runtime-worker`, which the monoserver's pools call ([`singleuser/monoserver`](../monoserver/README.md)).

| Package | What |
|---|---|
| [`pyodide-host`](pyodide-host/README.md) | `@microquant/pyodide-host`: the worker that runs Python bricks on bridge-core in Pyodide, with its assets, and the hosts' frame document, which the webR hosts' frame loads too |
| [`webr-host`](webr-host/README.md) | `@microquant/webr-host`: the worker that runs R bricks on the R bridge in webR, R compiled to WebAssembly, with its assets |

## How they fit together

- The app's page starts the monoserver's worker, whose Python and R pools ask the window for a host when a brick needs one, through `@microquant/backend-worker` ([`singleuser/client`](../client/README.md)).
- The window starts the hosts in a hidden frame, the Pyodide host's frame document, in an opaque origin, so a brick can't reach the workspace in the app's storage.
  The webR hosts get a frame of their own, which opens only when the first R brick runs, so a page that runs no R brick loads no webR file.
- The window fetches each host's files for it, from its own caches, so bricks run offline once their files are cached.
- The bridges that the hosts run are in `common/workers`: bridge-core, in Python ([`common/workers/py`](../../common/workers/py/README.md)), and the R bridge ([`common/workers/r`](../../common/workers/r/README.md)).
- Each host's `build:assets` writes the folder that its worker starts from, which the app serves at `pyodide/` and `webr/`.

## Run

From the repo root:

```bash
npm ci
npm test --workspace @microquant/pyodide-host            # the unit tests, without Pyodide
npm test --workspace @microquant/webr-host               # the unit tests, on a fake webR
npm run test:pyodide --workspace @microquant/pyodide-host  # on Pyodide, with the assets, which need CPython 3.14
npm run test:slow --workspace @microquant/webr-host      # on webR in Node
```

Each package's README has the rest of its commands.
