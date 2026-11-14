# bridge-core in Pyodide

Boots Pyodide in Node with bridge-core (`common/workers/py`) ready to import, and runs bridge-core's tests there, and a brick library's tests and brick metadata. The Pyodide workers run bridge-core and the libraries' bricks in the browser, so their code is tested where it will run, and an encoder change or a brick that breaks under Pyodide fails a test.

## Run

From the repo root:

```bash
npm ci
npm run test:pyodide
```

This runs the library runner's tests and bridge-core's under Pyodide, then the encoder vectors against the `bridge-core-pyodide` conformance target. Each part runs on its own too; the pytest options go to bridge-core's tests:

```bash
npm run test:pyodide --workspace @microquant/bridge-core-pyodide [-- <pytest options>]
npm run conformance --workspace @microquant/conformance -- --vectors encoder --target bridge-core-pyodide
```

A Python brick library, such as a checkout of `micro-quant/brickutils` or `micro-quant/samples`, runs under Pyodide with the command in [A brick library's tests](#a-brick-librarys-tests).

The root `npm test` runs only this package's unit tests, which need no Pyodide packages.

## Pyodide and its packages

| What | From | Checked by |
|---|---|---|
| Pyodide 314.0.7, on Python 3.14 | the npm package `pyodide@314.0.7` | its integrity in `package-lock.json` |
| numpy, pandas, protobuf, pytest, micropip, the libraries' dependencies (`LIBRARY_PACKAGES`), the single-user edition's analytics libraries, statsmodels and scikit-learn (`ANALYTICS_PACKAGES`), and what they depend on | the release's tarball on GitHub, `pyodide-314.0.7.tar.bz2` | the tarball's SHA-256, pinned in `src/packages.ts`, and each package's SHA-256 in the release's `pyodide-lock.json`, on every load |
| A wheel of each library dependency Pyodide has no build of (`SDISTS`): ta 0.11.0 | its sdist on PyPI, built by the library's CPython | the sdist's SHA-256, pinned in `src/packages.ts`, with pip's `--require-hashes` |

The npm package holds only Pyodide itself. `npm run fetch --workspace @microquant/bridge-core-pyodide` puts the packages in `.pyodide/`, in this folder: it downloads the tarball (about 340 MB) once, unpacks the 43 packages it needs (about 60 MB), and does nothing on later runs. `test:pyodide` and `test:pyodide:library` run it first. Nothing is downloaded while the tests run: Pyodide loads the packages from `.pyodide/` only, with no CDN to fall back on. The fetch needs `curl`, and `tar` with bzip2.

The release ships Python 3.14.2, numpy 2.4.6, pandas 3.0.2, protobuf 7.34.1 and pytest 9.0.2.
The generated `*_pb2` modules come from protobuf 6.31, and protobuf's runtime takes gencode one major behind, so they import.
The unit tests check that the release's protobuf can import every module in `common/contracts/shared/py`.

## A brick library's tests

From the repo root, for a library's `<folder>`, with a venv outside the repo, `<venv>`, of the library's `requirements.txt` and the protobuf that the contracts' codegen pins, the workers' version:

```bash
python3 -m venv <venv>
<venv>/bin/pip install -r <folder>/requirements.txt "$(grep -E '^protobuf==' common/contracts/codegen/requirements.txt)"
npm run test:pyodide:library --workspace @microquant/bridge-core-pyodide -- <folder> --python <venv>/bin/python [<pytest options>]
```

The folder holds a workspace with the library, in format 3 or 4, and the python is a CPython with the library's requirements and protobuf. Relative paths are from where npm runs.
- **Format 3:** the folder holds the library's `pyproject.toml` and its package, whose wheel micropip installs.
- **Format 4:** the folder holds `settings.json`, whose `library.python` names the library, and `pyenv.json`, whose `packages` and `browserExclude` it declares, and the package is in `logicbricks/python/<library>/`. There is no wheel: the runner puts `logicbricks/python` on `sys.path`, as the app gives a worker a library's package, and micropip installs `pyenv.json`'s packages, each with its floor.
- **The format** is format 4 when the folder has a lock of format 4, or a file only format 4 has, as `bridge_core.workspace` tells it (`src/workspace.ts`).

The runner names no library itself.
CI's slow suite runs it on each Python library that the app pins (`singleuser/client/app/default-sources.json`), when the pins or the runner change.
It:
- builds the library's wheel with that python's `pip wheel --no-deps`, in format 3, and the wheels of the `SDISTS` the library depends on, or in format 4 that `pyenv.json` names, with `--require-hashes`. This step reads PyPI, for hatchling and the sdists;
- describes the bricks with `python -m bridge_core.library <folder> --browser` in that python;
- boots Pyodide as below and installs the wheels with micropip, and in format 4 `pyenv.json`'s packages, with no index it can reach (`index_urls=[]`), so a dependency that neither Pyodide's lock nor those wheels meet fails the run. micropip loads the library's other dependencies from `.pyodide/`;
- makes every HTTP request fail at once, naming its URL: requests, urllib and `http.client` in Python, and Node's `fetch`. The tests mock the hosts the feeds read, and whether a browser may read those hosts is a question for the app;
- describes the bricks in Pyodide, and compares the file with CPython's. Everything must be the same but floats, which may differ in their last digits (by 1e-12 relative): some bricks' sample inputs come from `np.sin` and the like, whose last bits differ between x86 and wasm32. Any other difference fails the run with a diff;
- runs pytest in the folder, as `python -m pytest` does, with no `.pytest_cache` or bytecode, and `library_plugin.py` as a plugin.

It exits with pytest's exit code, or 1 when the brick metadata differs.

### What skips

- **Modules a browser can't run.** A test file whose imports reach a module under a `browser-exclude` prefix in the library's `pyproject.toml`, or a `browserExclude` one in a format-4 workspace's `pyenv.json`, maybe through other modules, skips, naming that module and the line of the test file that reached it. A running test that imports one fails. The tests don't change for it, and CPython runs don't load the plugin. In the examples library, the test files that import a feed, a database driver or a web API that its `browserExclude` lists, such as its yfinance feed, skip.
- **Processes.** Tests that start a process skip on `sys.platform == "emscripten"`, such as examples' `test_two_processes_give_the_same_numbers`.

Each library's run lists its skips at the end (`-rs`).

## For a host

`loadBridgeCore(options)` starts Pyodide as a CPython host starts bridge-core (`common/workers/py/README.md`):
- it loads numpy, pandas and protobuf, and the `packages` you add, such as `TEST_PACKAGES`;
- it mounts `common/` at its own path, so paths are the same in Pyodide and on the machine, and puts `common/workers/py` and `common/contracts/shared/py` on `sys.path`;
- it sets `TZ=UTC` for this Node process before Python starts, so that bricks run in UTC as on the servers. Pyodide takes the time zone from JavaScript's `Date` when Python starts, and its `time` module has no `tzset`, so setting `TZ` in Python changes nothing. It fails if Python isn't in UTC.

The encoder itself doesn't depend on the zone: it sends a naive time as UTC, and the tests and vectors pass with Python in Europe/Rome too. The zone matters to bricks that read local time, such as `datetime.now()`. In a browser it is the user's, and Python can't change it, so the Pyodide worker that runs bricks in the browser, `singleuser/workers/pyodide-host`, puts them in UTC its own way.

## Files

| File | What |
|---|---|
| `src/packages.ts` | The release, the packages bridge-core and the library runner need, the analytics libraries, the sdists, and their checks against `pyodide-lock.json` |
| `src/fetch.ts` | Puts the packages in `.pyodide/` |
| `src/boot.ts` | `loadBridgeCore()` |
| `src/pytest.ts` | Runs the library runner's tests and bridge-core's under Pyodide |
| `src/library.ts` | Runs a brick library's tests and brick metadata under Pyodide |
| `src/library_plugin.py` | The offline network, the metadata comparison, and the pytest plugin that skips what `browser-exclude` leaves out |
| `src/pyproject.ts` | Reads a library's dependencies, and which of them Pyodide installs |
| `src/workspace.ts` | Tells a library's folder's format, and reads a format-4 workspace's library and `pyenv.json` |
| `test/library_plugin_test.py` | `library_plugin.py`'s tests, which `test:pyodide` runs under Pyodide |

The `bridge-core-pyodide` target is in `common/conformance` (`src/encoder/bridge-core-pyodide-target.ts`). It loads `bridge_core_host.py` into Pyodide and calls its `answer()`, so it runs the same host code as the `bridge-core` target, with the same known failures.
