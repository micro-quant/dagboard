# The app's client

The dagboard.ai app that runs in the browser, as three workspace packages.
It has no server of its own: its backend, the monoserver ([`singleuser/monoserver`](../monoserver/README.md)), runs in a Web Worker and keeps the workspace in the browser's IndexedDB.

| Package | What |
|---|---|
| [`app`](app/README.md) | `@microquant/app`: the React app, ui-core's and app-shell's pages on the app's routes, built with Vite into static files, with its headers, its release build and its browser tests |
| [`backend-worker`](backend-worker/README.md) | `@microquant/backend-worker`: the backend ports of `@microquant/api-core` over `postMessage` to the monoserver in its Web Worker, and the start of the workers that the monoserver runs bricks in |
| [`release`](release/README.md) | `@microquant/release`: a release's `release.json` and Brotli files, and the Service Worker that precaches each release, so a repeat visit starts from the browser's cache, offline too |

## How they fit together

- The app's page starts the monoserver in a module worker, and connects to it with backend-worker's `connectWorker`, whose ports the UI calls.
- When the monoserver needs a worker to run a brick, it asks the window through backend-worker, and the window starts a Pyodide host or a webR host ([`singleuser/workers`](../workers/README.md)) in the hosts' frame.
- The app's release build writes the release with `release`, and adds its Service Worker, `sw.js`.
  `vite dev` and `vite build` don't use it.

## Run

From the repo root:

```bash
npm ci
npm run dev --workspace @microquant/app   # the app in Vite's dev server, on http://localhost:5173/
npm run su                                 # all of it locally, as singleuser/dev's README says
```

Each package's README has its own commands and tests.
