# The webR host

The `@microquant/webr-host` workspace package is the worker that runs R bricks in the browser.
It runs one brick at a time, on the R bridge (`common/workers/r`) in [webR](https://github.com/r-wasm/webr), R compiled to WebAssembly.
Each worker serves the runtime worker methods of `@microquant/contracts/runtime-worker`, which the monoserver's R pool calls, as the [Pyodide host](../pyodide-host/README.md) does for Python.
The app starts a worker only when the first R brick runs, so a page that runs no R brick loads no webR file.

## Run

From the repo root:

```bash
npm ci
npm test --workspace @microquant/webr-host           # the unit tests, on a fake webR
npm run build:assets --workspace @microquant/webr-host [-- --out <dir>]
npm run test:slow --workspace @microquant/webr-host  # the host on webR in Node
```

`test:slow` first fetches webR into `common/workers/r/.webr/` (`npm run fetch --workspace @microquant/r-bridge`), and runs the tests with the process in `TZ=America/New_York`.

## The assets

`build:assets` (`build/assets.ts`, from `build/plan.ts`) writes the folder that a worker starts webR from, `dist/` by default, which the app serves at `webr/`, or `webr/<h>/` in its release, where every file is lazy.

- webR's runtime, unmodified, from the tarball of its release on GitHub: `webr.mjs`, `webr-worker.js`, R's WebAssembly, its BLAS and LAPACK, and `vfs/`, base R's library.
  The REPL and the source maps stay out.
- R's recommended packages, in `packages/`, as webR's package repository builds them: MASS, Matrix, lattice, nlme and survival.
- The R bridge's own packages there too, which `@microquant/r-bridge/packages` pins: bit64 and nanotime, for int64s outside R's integers and times with nanoseconds, with bit, Rcpp, RcppCCTZ and zoo, which R loads with them.
- The licence texts of webR, R and the packages, which the app's `licenses.txt` shows with links to their source.
- The R bridge's files, in `bridge/`.
- `libraries.json`: R's brick libraries, from the default library's `userlibs/`, such as `rexamples` in `userlibs/examples/r`, each with its package code and its bricks' code, as `@microquant/r-bridge`'s `RLibrary`.
  The build reads them from their source packages, which `userlibs/release/release.py r-packages` writes with `python3`, or the Python that `PYTHON` names, as the library's release holds them.
  The app lists their bricks from the Pyodide host's `libraries/` instead, so listing them loads no webR file ([the Pyodide host](../pyodide-host/README.md#the-assets)).
  An app with default sources gives its workers the default sources' copies with Start instead, which they attach in place of these.
- `environment.json`: the managed R environment (`src/environment.ts`), kept as the Pyodide host keeps Python's: its base, R's base packages and the bridge's, its allow-list, R's recommended packages, and what each library declares off the base.
  The build refuses a library that declares a package off both, and names it.
  The monoserver reads the file (`singleuser/monoserver/src/environment.ts`) to refuse a source whose R library does.
- `webr.json`: the environment release it's part of, the Pyodide host's `ENVIRONMENT_RELEASE`, webR's version, R's, R's packages and each file's SHA-256.
  A change to webR, R, R's packages, the R bridge or R's libraries needs a new release name, as a change to Pyodide does, so a workspace pinned to the earlier one keeps its webR folder until it takes the update.

Each file from outside is checked against the SHA-256 that `build/plan.ts` pins, and the downloads are kept in `.build/`.
webR is never fetched from a CDN.

`src/runtime.ts` names webR's version, R's and R's packages, which the monoserver's runtime catalogue lists for `_root.lib/r`, so a bundle's runtime lock pins them.
The slow tests check them against the R that runs.
The lock pins R's brick libraries too, at their versions, as Python's pins the Python libraries: `src/libraries.json`, which `userlibs/release/release.py bump --app` sets, and the tests check against `userlibs/r`.

## The worker

- **Its port.** The window passes the worker the port the monoserver calls it on, with `CONNECT` (`serveConnections`).
  The worker serves `singleuser.RuntimeWorker/Start`, then a temporary brick's three `mq.faasd.WorkerService/` methods, `ComputeTmpFn`, `ExtractTmpFnMetadata` and `ValidateSyntax`, in binary protobuf, and `singleuser.RuntimeWorker/PutDataFiles` (`webrHost`).
- **Start** starts webR from the assets that it names, sets R's zone to UTC, as on the servers, loads the bridge, and attaches each of R's libraries, once per worker.
  Its `rLibraries`, such as the app's default R libraries from their archives, take the place of the assets' libraries of the same names, and the assets' others stay.
  Where they replace every library the assets hold (`R_LIBRARIES`), the browser's worker doesn't fetch the assets' `libraries.json` at all (`needsAssetsLibraries`); otherwise it fetches it at Start.
  `rLibraries` that aren't a list of R libraries are `INVALID_ARGUMENT`, before webR starts.
  A failure is `UNAVAILABLE` "webR failed while starting: …".
- **Compute** runs a library brick, `<library>.<module.path>` such as `rexamples.ts.stl`, as a temporary brick, with the libraries attached.
  A brick the libraries don't have is `NOT_FOUND`.
  A second Start is `FAILED_PRECONDITION`, and so is a method called before Start.
- **R's packages.** Start puts shims for `library()`, `require()`, `requireNamespace()`, `::` and `:::` on R's search path (`src/packages.ts`), so a brick's first `library(survival)` mounts that package from `packages/` in the assets, with the ones R loads with it, and nothing else.
  A package is an archive webR mounts in R's library without unpacking it, read through the same relayed fetch as webR's own files, so each one is fetched once and cached for offline use.
  A package is fetched only when a brick loads it, so a page that runs no R brick fetches none of them.
  The shims for `data(package = )`, `loadNamespace()`, `attachNamespace()` and `system.file(package = )` mount the package they name too, so these work before any `library()`.
  R reaches `base::library` from inside a package's namespace, where the shims can't catch it, so the packages one needs are mounted with it, up front (`R_ASSET_PACKAGES`' `needs`).
  The bridge reaches bit64 and nanotime the same way, with `pkg::fn`, the first time it gives a brick a value of one.
  While a library's code runs, its package code at Start and its bricks at Compute, the shims load only the base's packages and those its `DESCRIPTION`'s `Depends` and `Imports` declare, and refuse any other by name before mounting it.
  A temporary brick, the workspace's own code, loads any package of the environment.
  A package the environment doesn't hold fails a brick's `library()`, `pkg::fn` and `pkg:::fn` with an error that says so, named in the brick's own call, and `require()` gives `FALSE` with that warning.
  Bricks can't install packages: `install.packages()` and webr's `install()` refuse, as Python's environment never holds micropip.
  In Node, `build/packages.ts` (`@microquant/webr-host/packages`) downloads the pinned packages into `.build/assets/packages/`, and load names that folder instead of the assets, for the host's slow tests, the R libraries' checks and the samples' recording.
- **What it doesn't serve.** The analyser's and the scan's methods, which only Python has, are `UNIMPLEMENTED`.
- **Errors.** A brick that doesn't load, code that doesn't parse, an interrupted brick and the bridge's own failures are `INTERNAL`, with the message.
  A webR that fails, as when its worker stops, fails that call and every later one `UNAVAILABLE`, so the pool runs them in another worker.
  A brick's `quit()` or `q()` is the brick's error, with its line, and R lives on: Start puts a `quit` and a `q` that stop on R's search path (`src/quit.ts`).
- **Data files.** PutDataFiles writes each file at `data/<path>` under R's working directory, after it removes the files `remove` names and the folders they leave empty.
  A path with `..`, `.` or empty parts is `INVALID_ARGUMENT`, before anything changes.
- **Interrupts.** While a brick runs, the host reads the interrupt buffer that Start gave every 50 ms, and interrupts R on SIGINT.
  It interrupts R once a call, though the pool writes SIGINT again until the brick ends: webR keeps each interrupt until R takes it, and a second one would reach R where nothing catches it, which ends webR's session.
  The bridge catches the interrupt, so the next brick runs in the same worker.
- **What it's doing.** The worker's global `mqState()` says what the host is doing and for how long, with the files it waits for, so a test can say where a worker stalled.

## In the browser

`src/worker.ts` is the worker's entry, and `src/browser.ts` starts webR in it.

- **Isolation.** webR's channel needs `SharedArrayBuffer`, so R runs only on a cross-origin isolated page: not in an AI client's frame.
- **webR's own worker.** webR starts a worker of its own, which the host starts from a `blob:` URL, or a `data:` URL in WebKit, with a shim before webR's script (`src/shim.ts`).
  The shim runs the scripts webR evaluates from `blob:` URLs, since the CSP allows no eval, and relays its `importScripts`, `fetch` and synchronous `XMLHttpRequest` to the host, through a `SharedArrayBuffer`.
- **The frame.** The app runs the workers in a frame of their own, the Pyodide hosts' document (`@microquant/pyodide-host`'s frame), in an opaque origin, so bricks can't reach the workspace.
  The window fetches the worker's files for it from its caches (`@microquant/pyodide-host/relay`), so R bricks run offline once their files are cached.
  In `vite dev`, the workers are module workers in the app's origin.
