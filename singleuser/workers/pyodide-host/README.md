# The Pyodide host

The `@microquant/pyodide-host` workspace package is the worker that runs Python bricks in the browser. It runs one brick at a time, on bridge-core (`common/workers/py`) in Pyodide. Each worker serves the runtime worker methods of `@microquant/contracts/runtime-worker`, which the monoserver's pool calls (`singleuser/monoserver`, [the pool](../../monoserver/README.md#the-pool)). The window starts as many workers as the pool asks for, in the app's frame, in an opaque origin, so that bricks can't reach the workspace ([the frame](#the-frame)).

## Run

From the repo root:

```bash
npm ci
npm test --workspace @microquant/pyodide-host           # the unit tests, without Pyodide
npm run build:assets --workspace @microquant/pyodide-host [-- --python <exe>] [--out <dir>]
npm run test:pyodide --workspace @microquant/pyodide-host
```

`test:pyodide` first fetches Pyodide's packages into `common/workers/pyodide/.pyodide/` ([bridge-core in Pyodide](../../../common/workers/pyodide/README.md)), and builds [the assets](#the-assets) with `python3.14` where it's on PATH, else `python3`, which must be CPython 3.14. Then it runs `test/pyodide/` with the process in `TZ=America/New_York`. The root `npm run test:pyodide` runs it last.

## The worker

- **Its port.** The window passes the worker the port the monoserver calls it on, with `CONNECT` (`serveConnections`). The worker serves on it `singleuser.RuntimeWorker/Start` and then faasd-worker's four `mq.faasd.WorkerService/` methods, each in binary protobuf as a `Uint8Array` (`pyodideHost`), the analyser's: `singleuser.RuntimeWorker/AnalyzeCode` and `ReadCode` for code, `AnalyzeProject` for a project's zip, and `AnalyzeSheet`, `ReadSheet` and `SheetTables` for an Excel workbook or a CSV file alone, and `singleuser.RuntimeWorker/PutDataFiles`, which gives it the workspace's data files a brick reads.
- **Start** is answered once the runtime is ready:
  1. it replaces the worker's `Date` with a UTC one;
  2. it starts Pyodide from the assets URL that Start gives (`loadFromAssets`, in `src/worker.ts`), and posts `PYODIDE_LOADED` to the window, which the app waits for before the rest of its release downloads;
  3. it hands Python the interrupt buffer, when Start brings one;
  4. it checks that Python is in UTC, and imports the host's Python module.

  A failure is `INTERNAL` "could not start Pyodide: …". A second Start is `FAILED_PRECONDITION`, and so is a method called before Start.
- **Start's packages** are the files of brick libraries the worker imports from them rather than from the assets' lock: the default libraries' packages, which the monoserver gives from the commits the workspace reads its default sources at, and a git library's files at a commit, with its `pyproject.toml` at the top.
  The module writes them to `/mq/packages`, first on `sys.path`, before Start answers.
  It then loads no package of the lock for a top-level module they hold, so a default library imports from its files and its wheel in the assets never loads, while the packages its modules import still load as below.
  A default library's declaration is the environment's, and a git library's is its `pyproject.toml`'s.
  `libraryPackageFiles` (`@microquant/pyodide-host/library-package`) gives a library's package from a tree of its folder as the wheel holds it: its import package's files, data files among them, without its tests, its bytecode and the modules its `browser-exclude` lists.
- **Prestart**. A window that starts the worker before the pool asks for one can post it a `Prestart`, `{ kind: PRESTART, assets }` (`@microquant/pyodide-host/assets`), with the assets the pool's Start will name. The worker then starts as Start does, all but the interrupt buffer, and Start finds it started, or starting, and hands Python the buffer. A Start that names other assets is `FAILED_PRECONDITION`, and a prestart that failed fails Start as a start does. A Prestart after the first, or after Start, does nothing.
- **Bricks see UTC.** No browser API sets a worker's time zone, and Pyodide's C library reads local time from JavaScript's `Date`: Emscripten's `tzset`, `localtime` and `mktime` call its local getters, its constructor with several numbers, and `getTimezoneOffset`.
  - The worker's own `Date` is replaced with `utcDate()`, whose local time is UTC. `time.timezone` is then 0, `datetime.now()` gives UTC, and `mktime` round-trips.
  - A worker's `Date` is its own, so the window's dates keep the user's zone.
  - Python names the zone `UTC-0000`, where CPython names it `UTC`.
- **Each call.** The worker first loads the Pyodide packages that the call's code imports (`loadPackagesFromImports`): a temporary brick's code, or the module of a library brick before its first call. Then the Python module answers. Packages come only from the assets' lock. Python reads no interrupt while they load, since Pyodide unpacks each package in Python, and a `KeyboardInterrupt` there would leave it half written for good. A SIGINT written meanwhile stops the brick once the module answers, or the pool terminates the worker when loading outlasts the grace.
  - A library is a package too. Until it is loaded, the call's code imports the library alone, so the worker asks again once it loads.
  - The Python module reads the sources of the library's modules that the code reaches, as far as they import from their own package. A brick's helpers import packages that the brick doesn't name, such as a feed's client and requests.
  - It doesn't read modules that are imported already, in the standard library, or without a source, such as Pyodide's precompiled packages.
- **Reading code to import.** AnalyzeCode, ReadCode and AnalyzeProject take a `CodeFile`, `{name, data, steps?, member?}`, with the file's bytes as a `Uint8Array`, and answer JSON text: the analysis, valid against `common/contracts/ai/code-analysis.json`, `CodeSteps`, the source of the steps asked for, and a project's overview, valid against `common/contracts/ai/project-analysis.json`. With `member`, a path in a project's zip, AnalyzeCode and ReadCode read that file of it, named `<zip>/<path>`. The worker loads no package for them, since the analyser neither imports nor runs the file. A file the analyser refuses, such as a notebook in nbformat 3 for AnalyzeCode, is `INVALID_ARGUMENT`, saying why, and so is a request that isn't a `CodeFile`.
- **Reading a workbook to convert.** AnalyzeSheet, ReadSheet and SheetTables take a `CodeFile` too, an `.xlsx` or `.xlsm`, or a `.csv` read as a workbook with one table, with the ranges to read in `ranges` for ReadSheet, and answer JSON text: the analysis, valid against `common/contracts/ai/sheet-analysis.json`, `SheetCells` and `SheetTable`s. They evaluate nothing and load no package either. A workbook the analyser can't read, such as an `.xls`, and a range it doesn't have are `INVALID_ARGUMENT`.
  With `member`, they read a workbook of a project's zip, named `<zip>/<path>`, as AnalyzeCode does.
- **Scanning code from outside.** ScanCode takes `ScanFiles`, `{files, modules?}`, each file its path and text, and answers the static findings in them as JSON text, valid against `common/contracts/ai/code-scan.json`. It checks imports against the standard library, the files' own modules, `modules` and the modules that the lock's packages give, by their `imports`, so an import that none of them gives is flagged. Like the analyser, it loads no package and imports or runs nothing.
- **Data files.** PutDataFiles takes `{files: [{path, data}], remove?: [path]}`, with each file's bytes as a `Uint8Array`, and writes each file at `data/<path>` under the working directory Python starts in, where a brick's code reads it, such as `open("data/sales/Orders.csv")`, replacing any file there. It first removes the files `remove` names, with the folders they leave empty; a file that isn't there is no failure. A path with `..`, `.` or empty parts is `INVALID_ARGUMENT`, before anything changes, a file that can't be written, such as under another file's path, is `INTERNAL`, and so is a request that isn't one. It loads no package.
- **Interrupts.** On a cross-origin isolated page, the pool writes SIGINT to the buffer that Start gave, or in the frame, the frame does, when the pool calls `Interrupt`. Python raises `KeyboardInterrupt` in the brick, the call fails with `INTERNAL` "KeyboardInterrupt", and Pyodide sets the buffer back to 0. The host then forgets the Python modules the call imported, extension modules aside: the interrupt may have stopped an import halfway, and a package imported again would find the submodules it had imported and fail, as statsmodels and scipy do. They import afresh on the next brick that needs them. It reads the buffer before it sets it, so a SIGINT written between the two is lost, about 3 times in 100 in Node, and the pool writes it again every 100 ms until the call ends.
- **A Pyodide that fails.** A WebAssembly trap, as WebKit gives at times while a sample computes ("access to a null reference" in `__pyproxy_apply`), or a call through a null function pointer, fails Pyodide itself: no Python code can catch it, and Pyodide's API throws from then on. The call fails with `UNAVAILABLE` "Pyodide failed: …", and every later call with `UNAVAILABLE` "Pyodide failed in this worker before", without reaching Python. The host knows the failure by Pyodide's API, which throws, or by the mark Pyodide puts on the error, where handling it failed too. Pyodide can also fail while it starts: Start then fails with `UNAVAILABLE` "Pyodide failed while starting: …", as it did in WebKit while it imported the host's module. The pool then runs the call once more in another worker.
- **A WebAssembly call that stalls**. In WebKit, a `WebAssembly.instantiate` of a package's shared library, as Start loads the host's package, at times never settled, while the worker went on answering, so Start waited for good.
  The worker bounds `WebAssembly.compile` and `instantiate` to 30 s each (`src/wasm.ts`), and a call that gives no answer fails with "WebAssembly.instantiate of … KiB gave no answer in 30 s".
  The host then counts its runtime as failed, as for a trap: Start fails with `UNAVAILABLE` "Pyodide failed while starting: …", or the brick whose imports loaded the library with `UNAVAILABLE` "Pyodide failed: …", and every later call too, so the pool runs the call once more in another worker.
  The streaming calls aren't bounded, since they take as long as their download.
- **What it's doing.** `state()` says what the host is doing and for how long: waiting for Start, starting Pyodide, answering a method, loading the packages a brick imports, or idle after a method, and how that failed. The worker gives it as its global `mqState()`, with the files it asked the window for that haven't come and how long each has waited, so a test can say where a worker stalled. A worker that runs Python answers nothing, this included, until Python returns.

## The frame

The app runs the workers in a hidden frame, `pyodide-frame.html`, whose document, program and messages are here, and whose window end is the app's `src/pyodide-frame.ts`.

- **The document** (`src/frame-document.ts`): `FRAME_DOCUMENT`, with its bootstrap inline, and the headers the app sends with it, `FRAME_HEADERS`: its CSP, `FRAME_POLICY`, and `Cross-Origin-Resource-Policy: cross-origin`, since Firefox checks the frame's CORP against its opaque origin. The policy's `sandbox allow-scripts` gives the frame an opaque origin, where IndexedDB, the origin's private file system and the Cache API throw, in the workers it starts too. It lets the frame run its bootstrap, by hash, and scripts and workers from `blob:` and `data:` URLs, and the workers compile WebAssembly and call any host, as bricks do. Nothing loads from the app's origin, which is another origin to the frame. The window frames it without the `sandbox` attribute, since a Service Worker serves no navigation into a frame that the attribute sandboxes, and the app runs bricks offline.
- **The program** (`src/frame.ts`): the bootstrap waits for the window's `FRAME_LOAD`, with the program and a port, and runs the program, `FRAME_PROGRAM`, from a `blob:` URL. So the program comes from the window's own release, as a frame that the Service Worker serves from a newer one runs it too. It answers `ready`, with whether its origin is opaque, which the window requires, and whether it's cross-origin isolated. The window sends the hosts' worker script once, as text, and the frame starts each host from it, in a classic worker from a `blob:` URL that imports the script as a module from another, since an opaque origin can start no module worker from one in Chromium. Messages that come before the module has loaded wait for it. WebKit starts no worker from a `blob:` URL there, under the page's COEP, and its workers import none, so where a first worker from one fails, the frame starts each host as a module worker from a `data:` URL of the script, which WebKit isolates too. The window starts a host with `start`, which brings the port its files come on, and connects it with `connect`, which brings the port the monoserver calls it on. So a host the window prestarts starts before the pool asks for it, and the frame passes it the window's `Prestart` after `RELAY`. A worker that fails, or whose script does, exits, saying why.
- **Interrupts.** No `SharedArrayBuffer` of the monoserver's reaches the frame, which is another agent cluster, so the frame relays each worker's port: where it's isolated, it gives Start a buffer of its own, writes SIGINT to it on `singleuser.RuntimeWorker/Interrupt` while a call runs, and clears it before a call's answer goes back, so a late `Interrupt` never reaches the next brick. Where it isn't, `Interrupt` is `UNIMPLEMENTED`, and the pool terminates the worker.
- **Files** (`src/relay.ts`). The app's Service Worker serves nothing to the frame's opaque origin, so the window fetches the worker's files for it, from its caches, and passes their bytes on a port, which the frame gives the worker with `RELAY` before `CONNECT`. The worker's fetch then asks the window for any URL under the assets' folder, Pyodide's own script included, which it runs from a `blob:` URL, or a `data:` URL where `RELAY` says so, as in WebKit, and the network for the rest, as a brick's own requests. It asks for the files that start Pyodide as soon as `RELAY` comes, as Pyodide's loader fetches them while its script loads. The window answers only for URLs under that folder.
- **Pyodide's own files from jsDelivr**. Where a release takes them from outside the app, the window's start names their folder, `core`, which `RELAY` passes on, and the worker starts Pyodide's module, WebAssembly and standard library from there, and its packages by the URLs the lock names.
  The window fetches those files for the worker too, from the Service Worker's cache where it has them, and passes one on only once it matches the SHA-256 that the release pins for it (`PinnedFiles`), so a file that isn't the one pinned never reaches the worker: the worker's fetch fails with "… isn't the file this release pins, so it won't run", and so does Start.
  A folder that fails to answer is tried again after 1 s and 4 s (`RETRY_MILLISECONDS`), and then the release's fallback folder, if any, with the same checks.
  The window answers for no other file of that folder.

## The Python module

The package `py/pyodide_host/` (distribution `pyodide-host`, which the assets hold as a wheel) answers each call with bridge-core, as faasd-worker's servicer does.
Its `__init__.py` exports the functions the worker calls, and lists its modules.

| Method | bridge-core |
|---|---|
| `Compute` | `runner.compute`. The library brick `<package>.<module.path>` is imported by name on its first call and saved with `importer.save_module` |
| `ComputeTmpFn` | `runner.compute_tmp_fn` |
| `ExtractTmpFnMetadata` | `runner.extract_tmp_fn_metadata` |
| `ValidateSyntax` | `syntax.validate_syntax` |
| `AnalyzeCode` | `analysis.analyze`, in compact JSON. `code()` answers it, and imports `bridge_core.analysis` on its first call |
| `ReadCode` | `analysis.read_code`, in compact JSON |
| `AnalyzeProject` | `analysis.analyze_project`, in compact JSON |
| `AnalyzeSheet` | `analysis.analyze_sheet`, in compact JSON |
| `ReadSheet` | `analysis.read_sheet`, in compact JSON |
| `SheetTables` | `analysis.sheet_tables`, in compact JSON |
| `ScanCode` | `scan.scan`, in compact JSON. `scan()` answers it, and imports `bridge_core.scan` on its first call |
| `PutDataFiles` | None: `put_data()` writes and removes the files with Python's `os` |

- **Errors.** A library brick that isn't there, or a module with no `handle`, is `NOT_FOUND`. The bridge's own failures are `INTERNAL`, with the exception's text, such as a temporary brick whose import raises or code that doesn't compile. A `BaseException` such as `SystemExit` is also `INTERNAL`, naming its type.
- **A brick's own error** is no failure: it comes back in the `FunctionResponse`, with its logs.
- **A brick's logging.** While a brick's call runs, its loggers log at INFO and above unless it sets another level, such as with `logging.basicConfig(level=...)`, and each line goes to the call's logs as faasd-worker prints a brick's: `LEVEL: message`, on stdout below WARNING and on stderr from WARNING up. The bridge's own loggers, `bridge_core` and `app`, stay out below WARNING. Each call starts every other named logger with no level, handlers or filters of its own, as faasd-worker does, so that what a brick sets on one, such as on `logging.getLogger(__name__)`, which every temporary brick shares as `tmp`, reaches no later brick. After the call, the root logger, `logging.disable` and `logging.basicConfig` are back as they were.
- **A brick's requests** through urllib3, which requests uses, leave `User-Agent` to the browser. urllib3 2.5 drops the header on its XHR route only, as it compares names in lower case there, and sends it on its fetch routes, which Firefox then asks the server to allow with a CORS preflight, which a server that allows any origin rarely answers. The module adds the header, as urllib3 stores it, to those its fetch routes leave out, when urllib3 imports them. The app's workers took only the XHR route before the frame, whose policy lets urllib3 start the worker its fetch route needs.

## The assets

`build/assets.ts` writes the static folder that a worker starts Pyodide from, `dist/` by default. The app's release serves it, with content-hashed names. It holds:

| What | From | Checked by |
|---|---|---|
| Pyodide's script and WebAssembly, and its standard library | the npm package `pyodide@314.0.7` | its integrity in `package-lock.json` |
| Pyodide's packages of the managed Python environment: `build/plan.ts`'s `BASE_PACKAGES` and `ALLOWED_PACKAGES`, and what they depend on (21 packages) | bridge-core-pyodide's folder, from the release on GitHub | each file's SHA-256 in the release's lock |
| certifi, idna and urllib3, in versions that fix the release's advisories, in place of the release's builds | their sdists on PyPI | their SHA-256, pinned in `build/plan.ts`'s `UPGRADES` |
| Wheels of bridge-core with the shared `*_pb2` modules, and of the host's module | `pip wheel` of each folder | |
| Each brick library's wheel: `brickutils` and `examples`, at the default library's version | the default library's release ([below](#the-librarys-release)) | their SHA-256 in its manifest |
| ta 0.11.0, which examples needs and Pyodide has no build of | its sdist on PyPI | its SHA-256, pinned in bridge-core-pyodide's `SDISTS` |
| `libraries/<name>.json`, each library's file, without indents, since a first visit downloads them, and `libraries/index.json`, their names | `python -m bridge_core.library <folder> --browser`, in CPython | |
| `libraries/<name>.json` of each R library in `userlibs/`, such as `rexamples` in `userlibs/examples/r`, with `"language": "r"`, among the names in `index.json` | `@microquant/r-bridge`'s `libraryFile()`, which reads its bricks' roxygen tags without R | |
| `pyodide-lock.json`, which lists only these | the build | |
| `environment.json`, the managed environment: its base, its allow-list and what each library declares, which the host's wheel holds too, as `pyodide_host_environment.json` beside its module | `build/plan.ts`'s `environment()` | the build refuses a library that declares a package off the allow-list |

- **Loaded lazily.** `loadPackage` loads everything from that lock, with no micropip, from nowhere but where the lock names. A worker starts with the host's package, which brings bridge-core, numpy, pandas and protobuf. A library, and each package its modules import, loads when a brick first imports it. So in the lock:
  - a library's wheel, and ta's, depends on numpy and pandas only;
  - networkx depends on nothing, where the release's depends on matplotlib;
  - tzdata is what `zoneinfo` imports, since Pyodide has no system time zones.
    pandas names time zones through `zoneinfo` too, so the host loads tzdata for a brick that imports pandas, or a library module that does.
    pandas imports python-calamine and scipy inside the calls that need them, so the host loads each for code that names such a feature, such as `engine="calamine"` or `win_type=`, where the code may import the package.
  
  scipy then loads only for the bricks that import it, such as `stats.ols`, and so do statsmodels and scikit-learn, which the edition offers bricks besides the libraries' needs. So do the examples' file and database readers: the file bricks reach python-calamine, for Excel, and pyarrow, for Parquet, so a file brick's first call loads both, whatever the file, and the SQLite bricks need nothing more, since Pyodide 314's standard library has sqlite3. It ships no visualisation library, since the widgets draw, and no PDF library. `lazyPackages()` in `build/plan.ts` names the allow-list's packages and what they depend on, but the base's, which the app's release leaves for the Service Worker to cache when they're first fetched.
- **The managed environment.** Every browser gets one Python environment, which `build/plan.ts` keeps:
  - its base, `BASE_PACKAGES`: numpy, pandas and protobuf, with bridge-core and what they depend on, loaded when a worker starts;
  - its allow-list, `ALLOWED_PACKAGES`: the optional packages, each loaded the first time a brick imports it. `NEVER_ALLOWED` names what it never holds: micropip, and plotting and UI packages;
  - each library declares the optional packages its bricks import in its `pyproject.toml`'s `[tool.bricks]` packages.

  The host's module refuses a brick's import outside the standard library, the base, its library's own modules and the packages its library declares, by name, before the call runs, and gives `loadPackagesFromImports` only what the environment holds. A git library's declaration comes in its `pyproject.toml` with Start's packages, and a temporary brick's code, the workspace's own, may import any allow-listed package. The monoserver reads `environment.json` (`src/environment.ts`) to refuse a source whose library declares a package off the allow-list, and to fetch ahead, as a computation starts, the files of the packages its bricks' libraries declare.
- **Its releases.** Each build names its release of the environment in `environment.json`'s `release`, `ENVIRONMENT_RELEASE` in `build/plan.ts`, such as `py-2026.10`: `py-<year>.<month>`, and `.<n>` for a later one in the same month.
  Name a new release whenever a change could change what a brick computes, such as Pyodide's version, a package's, bridge-core's or the base's.
  A workspace's lock pins a release, its bricks run on it until the user takes the update, and a library may name the oldest it needs in its `pyproject.toml`'s `[tool.bricks]` `requires-environment` ([the monoserver](../../monoserver/README.md)).
  The app's release keeps every release's assets ([the release build](../../client/app/README.md#the-release-build)).
- **Precompiled.** Every zip is stored uncompressed, by `build/repack.py`:
  - the standard library and Pyodide's packages hold bytecode instead of sources;
  - that bytecode has no column tables, which a traceback reads to underline part of a source line, since there's no source line to underline: `build/repack.py` writes it in a Python started with `-X no_debug_ranges`, and they were about a tenth of what a first visit downloads;
  - the wheels the build makes keep their sources, for tracebacks and the bricks' code, with an unchecked `__pycache__/*.pyc` beside each;
  - a library's wheel leaves out the modules that its `browser-exclude` lists, which a browser can't run and its file doesn't list;
  - a wheel's `RECORD` lists bytecode with no hash, as pip does when it compiles.
- **The runtime's packages.** The build writes `src/packages.json`, every package of the lock by name and version. The monoserver's runtime catalogue reads it (`@microquant/pyodide-host/packages.json`), so a bundle's runtime lock pins them. `test/build.test.ts` checks it against `build/plan.ts` without building, so a change to the plan needs a build.
- **The library's releases.** The build copies `userlibs/release/releases.json`, the bricks each release of the default library added, changed and removed, to `src/library-releases.json` (`build/library-releases.ts`). The monoserver reads it (`@microquant/pyodide-host/library-releases.json`), so a dagboard built with an older library says which of its bricks changed since. Its tests fail until the copy matches.
- **Pyodide from jsDelivr**. `cdnAssets()` (`build/cdn.ts`) makes, from the assets, those of a release that takes Pyodide's own files from jsDelivr's copy of the pinned release, `CDN_URL`, never `latest`: the folder without Pyodide's core, standard library and packages, with a lock that names those packages by their URLs and the release's SHA-256, which Pyodide accepts as they are and checks.
  The lock, the libraries' files and the wheels the build makes stay.
  It gives each external file with its size and SHA-256, from the files the repo pins rather than the CDN: the core and the standard library from the npm package, whose files are the release's, and the packages from bridge-core-pyodide's folder, which `fetch` checked against the release's lock.
  Those are the release's originals, not repacked, so they hold sources rather than bytecode.
  The app's release build uses it with `PYODIDE_SOURCE=cdn` ([the app](../../client/app/README.md#the-release-build)).
- **The build** needs CPython 3.14, whose bytecode Pyodide 314 runs, and reads PyPI. It keeps a venv for each library in `.build/`, with the library's `requirements.txt` and bridge-core's protobuf. pip builds the wheels there, and bridge-core describes the bricks.
  It records, in `.build/built.json`, a hash of the files it built each folder from (`build/inputs.ts`): the libraries and their release script, bridge-core, the R libraries and the R bridge's reader, the package lists and this package's Python and build.
  `npm run su` builds the assets again when the hash differs.

### The library's release

The assets take the brick libraries only from the default library's release: each library's wheel and version, and its R libraries.
The app and the site take the samples from it too: `releasedSamples()` gives the folder of its `dagboards/` and `answers/`, which `@microquant/samples` reads ([the samples](../../samples/README.md)).
`LIBRARY_RELEASE`, in `build/library/sources.ts`, is the one place that says where the release comes from, exported as `@microquant/pyodide-host/library`.
Whatever else reads the libraries' or the samples' files, a build, the licences or a test, reads them through it, with `releasedLibraries()`, `releasedRLibraries()`, `rLibraryFolder()` or `releasedSamples()`, or reads a fixture of its own.
It has two kinds, and `LIBRARY_RELEASE` is the tree's:
- **`tree`: this commit's libraries.** The build runs `userlibs/release/release.py build` with the first library's venv, and checks that the manifest holds every Python library in `userlibs/`, `brickutils` in `userlibs/py/brickutils` and `examples` in `userlibs/examples/py`, at the version its `pyproject.toml` carries, with the wheels it names ([userlibs/release](../../../userlibs/release/README.md)).
  The samples are the files in `userlibs/`, which the release copies as they are.
  A build of the app isn't a release, so it asks for the bricks changed since `HEAD` (`--since HEAD`): that works in CI's shallow clones, and whether or not the version moved.
- **`release`: the published releases that the app's `default-sources.json` names** (`pinnedRelease()`), each by its tag, `ref`, and the SHA-256 of its `source.zip`, `sha256`, the repo's libraries and samples in the repo's own layout, which the repo's release script publishes.
  The app itself reads the repos at those tags as git sources; these tools read the releases' archives for the builds and tests that need the libraries' files.
  - `fetchDefaultSources()` fetches each archive from the release's public download URL, `https://github.com/<owner>/<repo>/releases/download/<tag>/source.zip`, with no token, checks it against the pin, and keeps it in `.cache/default-sources/<sha256>.zip` at the repo's root, which `npm ci` leaves alone.
    It makes no request for an entry that names no `sha256` or an archive already kept, and tries a download again when the network or the server fails.
  - `npm run fetch:libraries`, from the repo's root, runs it (`build/fetch-libraries.ts`), and so do both hosts' `build:assets`, the app's Vite config and release build, and, as their global setup, the Vitest configs of the packages whose tests read the libraries.
  - Whatever reads the release unpacks the archives the first time, synchronously, into `.cache/libraries/<pins>/`, in the layout `libraryFolders()` reads: an archive with a library at its top, as brickutils', to `py/<name>/`, and one with `py/` and `r/`, as the samples', to `<name>/`, with its `dagboards/` and `answers/`, which are then the samples.
    An archive that isn't fetched fails with "run npm run fetch:libraries".
  - The build makes each wheel with `pip wheel --no-deps` of the library's unpacked folder, as the repos' release scripts do, and reads the R libraries from their folders, with neither the script nor git.
  - Each repo has its own version, so each R library must carry its own archive's Python library's version.
  - `npm run pin -- <name> <tag>` (`build/pin.ts`) pins a source to another release: it fetches the archive, and sets the entry's `ref` and `sha256`, the libraries' versions in `src/packages.json` and the webR host's `src/libraries.json`, and, from the archive that holds the samples, the copy of their index in `singleuser/samples/src/index.json`.
    It refuses a release whose libraries don't carry its tag's version.
    When the samples changed, their snapshots are then recorded again, with `npm run record --workspace @microquant/samples`.
- The libraries' folders still give what the release doesn't hold: each library's `requirements.txt` for its venv, its sources for its file, its `browser-exclude`, and the sdists it depends on.
- **R's libraries,** in the tree's release, come from the release's source packages of them, as the wheels do: the build checks that the manifest holds every R library in `userlibs/`, at the version its `DESCRIPTION` carries, with the packages it names, and reads each one that `tar` unpacks, for this host's `libraries/`.
  The webR host's build takes them from the packages too, which `buildRPackages()` has `release.py r-packages` write, for its `libraries.json`.
  Their `DESCRIPTION` carries the release's version, as `release.py` sets it, and `release.py` refuses one whose version isn't the Python libraries'.
  The Node harness and the samples read them from `userlibs/` with `releasedRLibraries()`, which refuses the same.

## Files

| File | What |
|---|---|
| `src/host.ts` | `pyodideHost`, the worker's handler, and `serveConnections` |
| `src/utc.ts` | `utcDate` and `useUtcDate`, the worker's UTC `Date` |
| `src/wasm.ts` | `boundWebAssembly`, the worker's bounded WebAssembly compile and instantiate |
| `src/assets.ts` | `loadFromAssets`, which starts Pyodide from the app's assets, or its core from jsDelivr, and loads the host's package with what it depends on; and the messages between the worker and the window, `PYODIDE_LOADED` and `Prestart` |
| `src/worker.ts` | The Web Worker entry (`@microquant/pyodide-host/worker`) |
| `src/frame-document.ts` | The frame's document and headers (`@microquant/pyodide-host/frame-document`) |
| `src/frame.ts` | The frame's program and its messages (`@microquant/pyodide-host/frame`) |
| `src/relay.ts` | The worker's files, fetched by the window, both ends (`@microquant/pyodide-host/relay`) |
| `src/packages.json` | The assets' packages, which the build writes (`@microquant/pyodide-host/packages.json`) |
| `src/library-package.ts` | `libraryPackageFiles`, a library's package as Start's packages carry it (`@microquant/pyodide-host/library-package`) |
| `py/` | The host's Python package, `pyodide_host`, and its `pyproject.toml` |
| `build/plan.ts` | What the assets hold, and what their lock changes in the release's entries |
| `build/assets.ts` | The build of the assets |
| `build/library.ts` | The default library's release: its build and the checks of its manifest, and every name of its parts in `build/library/` (`@microquant/pyodide-host/library`) |
| `build/library/sources.ts` | Where the release comes from: this commit's tree or the pinned releases, and the paths of the pins and caches |
| `build/library/fetch.ts` | Fetches the pinned releases' source archives into the cache |
| `build/library/zip.ts` | Reads a source archive's zip |
| `build/library/unpack.ts` | Unpacks the pinned releases' archives from the cache |
| `build/library/released.ts` | What the release holds without building it: its libraries' folders, its Python and R libraries, and where its samples are |
| `build/library-releases.ts` | The copy of the default library's releases that the app ships |
| `build/release-api.ts` | The API check of the default library's releases, which `userlibs/release/release.py` runs to choose the next semver release |
| `build/inputs.ts` | What the assets are built from, and the hash each build records |
| `build/cdn.ts` | The assets of a release that takes Pyodide's own files from jsDelivr, and those files with their pins (`@microquant/pyodide-host/cdn`) |
| `build/repack.py` | Precompiles a zip and stores it uncompressed |

## Tests

- `test/utc.test.ts` checks the UTC `Date` in a process in America/New_York. `test/host.test.ts` checks the handler on a fake Pyodide: the order of its calls, a prestart and the Start that claims it, the packages each call loads, in as many rounds as that takes, the analyser's and the scan's calls and PutDataFiles, which load none, the statuses it answers, and `UNAVAILABLE` once Pyodide has failed. `test/build.test.ts` checks the assets' plan, `test/library.test.ts` the library's release, and `test/library-package.test.ts` a library's package as Start's packages carry it. `test/frame-document.test.ts` checks the frame's bootstrap hash, policy and headers; `test/frame.test.ts` runs `FRAME_PROGRAM`'s text in a frame of stubs: `ready`, the hosts started from the script in classic workers that import it, or in module workers from `data:` URLs where no worker starts from a `blob:` one, held messages, a prestart, the relayed RPC, Start's buffer, `Interrupt` with and without isolation, `loaded`, failures and terminate; and `test/relay.test.ts` checks both ends of the files' relay over a MessageChannel, with the folder they answer for, prefetches, `useRelay` and `importScript`.
- `test/pyodide/host.test.ts`, run by `test:pyodide`, starts the host in a worker thread (`test/pyodide/node-host.ts`), in a process in America/New_York, and calls it over a MessageChannel, as the pool does. Pyodide comes from the npm package. bridge_core, the `*_pb2` modules, the host's module and bridge-core's fixture library (`common/workers/py/tests/library`) are mounted from the machine. The tests cover:
  - bricks in UTC;
  - the four methods, on the fixture library's bricks and on temporary ones;
  - faasd-worker's errors;
  - packages loaded from a brick's imports;
  - interrupts that stop a looping brick ten times in a row, written again every 100 ms as the pool does;
  - an interrupt that stops a package's import halfway, after which the package imports afresh;
  - a brick that calls a null function pointer with ctypes, which fails Pyodide, and the call after it;
  - AnalyzeCode on bridge-core's samples (`common/workers/py/tests/analysis`), which gives their expected analyses, and ReadCode, which reads their steps, with none of their packages loaded; and the files the analyser refuses, which ReadCode reads; AnalyzeProject on the sample project's zip, which gives its expected overview, and a file of it read by its member as it is alone, with its hidden files refused;
  - AnalyzeSheet on bridge-core's sample workbook, which gives its expected analysis, ReadSheet and SheetTables on it, and a file and a range they refuse;
  - ScanCode on bridge-core's scan fixtures (`common/workers/py/tests/scan`), with the lock's and the request's modules, an unreadable file, and none of their packages loaded;
  - PutDataFiles: a brick that sums a CSV it reads at `data/<path>`, the file replaced, paths refused with nothing written, a file under another file's path, and files removed with the folders they leave empty;
  - scipy loaded whole while SIGINT stops the brick that imports it, so the next brick imports it.
- `test/pyodide/assets.test.ts` starts the host from the assets instead (`test/pyodide/node-assets.ts`), with every fetch failing. Only Pyodide's script and WebAssembly come from the npm package, since Node reads the script as CommonJS only there. The tests cover:
  - a lock that lists what `src/packages.json` lists;
  - a worker that starts with bridge-core and the host only, precompiled;
  - a library, and ta, tzdata, networkx and scipy, loaded when a brick first imports them, and requests and cachetools for a feed whose client imports them;
  - tzdata, loaded for a brick that imports pandas alone and converts to a named time zone;
  - every brick of every library, run with its fixtures. A brick that reaches the network fails here, since requests can't block in Node without JSPI, and two examples raise on purpose. The app's browser tests run them in a browser.
- `test/pyodide/start-packages.test.ts` starts the host from the assets too, with the libraries' packages in Start's, as `libraryPackageFiles` gives them from the libraries' folders, and runs every library's bricks from them, with neither library's wheel loaded.
