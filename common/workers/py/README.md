# bridge-core

The Python bridge between microQuant's DAG engines and Python bricks: it imports, describes, runs and encodes bricks, for faasd-worker in CPython and for the Pyodide workers in the browser, with the same code in both.

| Module | What |
|---|---|
| `bridge_core.importer` | Imports bricks: a library's from a folder, a library's bundle as a tree of modules, a temporary brick from its code |
| `bridge_core.meta` | Describes a brick from its signature and annotations, as `FunctionMetadata` |
| `bridge_core.describing` | The describer's code, one module per part of a brick's description: what its module says in `brick_kind`, `brick_cache` and `brick_secrets`, the data type of a type hint, and its inputs' and outputs' specs. Callers import it from `bridge_core.meta`, which re-exports the names of these modules |
| `bridge_core.encoder` | Decodes `wire_types.Value` into what a brick receives, and encodes what it returns |
| `bridge_core.encoding` | The encoder's code, one module per kind of value: scalars, arrays, index, series, dataframes and multimaps, with the scalar types and their compatibility, and `encode` and `decode`, which pick the module for each value. Callers import it from `bridge_core.encoder` |
| `bridge_core.runner` | Runs a brick on a request: faasd-worker's compute path, without gRPC |
| `bridge_core.running` | The runner's code, one module per part of a call: its arguments, its env vars and working directory, the capture of its stdout and stderr, its warnings, and its error's stack trace and message. Callers import it from `bridge_core.runner`, which re-exports the names of these modules |
| `bridge_core.syntax` | Checks that a brick's code compiles, and says where it doesn't |
| `bridge_core.library` | Describes a library's bricks when an app is built: `python -m bridge_core.library` |
| `bridge_core.workspace` | Reads a workspace kept in a folder in format 4, as far as its Python library needs: its settings, its declarations and where its package is |
| `bridge_core.analysis` | Analyses a notebook, a module or a project's zip to import, without running it, and an Excel workbook or a CSV file to convert, without evaluating it: `python -m bridge_core.analysis` |
| `bridge_core.scan` | Finds what code from outside the workspace does, before the user trusts it, without running it: `python -m bridge_core.scan` |

faasd-worker runs bricks on this package: its `faasd_worker.importer`, `meta` and `encoder` are these modules under their old names, for the code that imports them, and its gRPC servicer calls `runner` and `syntax`. It installs the `bridge-core` package from a copy of this folder.

## For a host

A host, such as faasd-worker's gRPC servicer or the Pyodide worker, calls `runner` and `syntax` with the shared messages in `faasd.proto`:

| Call | Takes | Gives |
|---|---|---|
| `runner.compute(request, app_name)` | `ComputeWorkerRequest`, for a library brick | `FunctionResponse` |
| `runner.compute_tmp_fn(request, app_name)` | `ComputeTmpFnRequest`, for a temporary brick | `FunctionResponse` |
| `runner.extract_tmp_fn_metadata(request)` | `ExtractTmpFnMetadataRequest` | `FunctionMetadata` |
| `syntax.validate_syntax(request)` | `ExtractTmpFnMetadataRequest` | nothing, or raises `InvalidSyntax` |
| `importer.import_tree(folder)` | a library's bundle, unpacked in a folder | its bricks by module path, each with its module and `FunctionMetadata`, and the modules that failed to import |

- **A brick's own error** comes back in the `FunctionResponse`, with the formatted stack trace in its details. Its logs come with it only when the request sets `with_stdouterr`; they always come with outputs.
- **The bridge's own failures** are raised for the host to report: `importer.MissingFunction` for a library brick that isn't imported (faasd-worker answers NOT_FOUND), and any other exception, such as a result that can't be encoded, as an internal error. A temporary brick whose code raises at import gives `runner.BrickImportError`, with the exception's text masked.
- **A brick's metadata** comes from its `handle`'s type hints and docstring, and from its module's `input_fixtures`, `brick_kind` and `brick_secrets` (`meta.py`). `brick_kind = 'link'` gives `kind` "link", a Link Brick, and `brick_secrets` the names of the env vars it reads, in `secrets`. Any other kind, or a name that isn't letters, digits and `_`, is an error.
- **Env vars** come with each request, as plain values. While the brick runs they are all of `os.environ`, and the values of secure ones are masked in its error and its logs.
- **A temporary brick's code** is imported for each call, inside it, so what it runs at import sees the call's env vars too, and no other call reuses it. `extract_tmp_fn_metadata`'s request has no env vars, so its import sees an empty `os.environ`.
- **stdout and stderr** are captured for each call, including a temporary brick's import, into the response's logs, and also logged to the `app.<app_name>.<brick>` logger.
- **A library's bundle** is imported as a tree: the folder goes first on `sys.path`, so a brick imports its siblings as it does where it's developed, and each module whose code defines `handle` is a brick, under its path in the folder, such as `pricing.options`. Modules of the library the host imported at start, under a name the folder has too, are forgotten first. What a process imports stays imported, so a host imports one tree per process, and runs its bricks with `runner.run`.

The host also:
- puts `common/contracts/shared/py` on `sys.path`, for the generated `*_pb2` modules, which need protobuf 6.31 or a later 6.x;
- sets `TZ=UTC` before importing the bridge, so that bricks run in UTC as on the servers: the encoder sends a naive time, such as `datetime.now()`'s, as UTC;
- runs one brick at a time in a process, since a call replaces `os.environ`, `sys.stdout` and `sys.stderr` while it runs.

bridge_core runs in Pyodide, so import-linter forbids it to import `grpc`, `kubernetes`, `subprocess`, `threading` or `socket` (`[tool.importlinter]` in `pyproject.toml`).
It runs on numpy 2, pandas 2.3 and 3, and protobuf 6 and 7, and its tests pin Pyodide 314's numpy and pandas.

## A library's bricks, at build time

The single-user app lists a Python library's bricks from metadata computed outside the browser, so no Pyodide worker imports a library to list it.
A library's release writes it at each tag, as `.dagboard/libraries/<name>.json`, and the Pyodide host's build writes it for a library whose release has none.
From the repo root, in a venv with the library's requirements and protobuf 6.31, for the tests' library:

```bash
PYTHONPATH=common/workers/py:common/contracts/shared/py \
  python -m bridge_core.library common/workers/py/tests/library --browser -o singleuser/monoserver/test/registry/shapes.json
```

- **The library** is a workspace's folder, in format 3 or 4:
  - format 3: a folder with a `pyproject.toml` and one import package. `[project]` gives its distribution and version, and `[tool.bricks]` its `name` in the app and, in `browser-exclude`, the module paths in the package that a browser can't run, each with what's under it;
  - format 4: a workspace with its package in `logicbricks/python/<library>/`. `settings.json`'s `library.python` names the library and its package, and its `version` is the library's, and `pyenv.json`'s `browserExclude` lists the module paths a browser can't run. Format 4 names no distribution, so the library's name stands for it, as an R library's does.
- **The format** is format 4 when the folder has what only format 4 has: a lock of format 4, or `settings.json`, `pyenv.json`, `renv.json` or `logicbricks/`. Any other folder reads as format 3, exactly as before.
- **The ids stay:** the package's folder has the library's name in both formats, so its bricks get the same module paths, and the app the same ids, `<library>/<module.path>`.
- **Bricks** are found as the importer finds them. With `--browser`, the excluded modules are left out before anything is imported, and the command fails, naming both, when a module it keeps imports one of them.
- **The file** has the library's name, package, distribution and version, and each brick's module path and `FunctionInfo` (its metadata with fixtures, and its code) in protobuf's JSON, with sorted keys, so the same library gives the same bytes. The monoserver's `loadLibrary` reads it (`singleuser/monoserver/src/registry/library.ts`).
- **It's a host:** it sets `TZ=UTC` before importing the bridge, and a brick's output at import goes to stderr, not into the file.
- **A workspace** that the single-user app keeps in a folder is such a library too: its `pyproject.toml`, or in format 4 its `settings.json`, names the workspace's library, whose package holds its bricks, and its `dagboards/`, `data/` and `.dagboard/` hold no package (`test_library.py`).

## A workspace in format 4

`bridge_core.workspace` reads a workspace's files as the app's readers do (`@microquant/contracts/repo-layout`), with the standard library only, so the scan imports it too:
- `read_settings`, `read_pyenv` and `read_renv` read `settings.json`, `pyenv.json` and `renv.json`, and check each against its JSON Schema, which the module holds without its descriptions;
- a file of a newer format raises `NewerFormatError`, and one the schema refuses `WorkspaceError`, naming each problem;
- `library_names` gives the libraries' names, with their defaults: `workspace` for Python, and the Python library's name for R when that's letters and digits alone;
- `detect_format` tells a listing's format as the app does, and `folder_format` a folder's;
- `python_library` gives a format-4 workspace's Python library: its name, the folder its package is in, `logicbricks/python`, which a runner puts on `sys.path`, its version, and what `pyenv.json` declares for it.

## Analysing a notebook or a module

Importing a notebook or a Python module into microQuant starts from an analysis of its code, which `bridge_core.analysis` makes without a model. An agent can read the analysis instead of the whole file, which saves tokens and keeps the code private, or skip it.

```bash
PYTHONPATH=common/workers/py python -m bridge_core.analysis report.ipynb > report.analysis.json
```

- **What it gives:** `analyze(filename, data)` returns a dict valid against `common/contracts/ai/code-analysis.json`, and `to_json()` writes it as the command does. It lists the steps, the names each defines, uses and changes, the flow between steps, candidate parameters and outputs, imports and installed packages, a notebook's saved outputs without their images, and issues such as a name used before any step defines it. The same bytes give the same result, byte for byte, in CPython and in Pyodide.
- **Steps:** a notebook's cells. A module's steps are its `# %%` cells, as VS Code and Jupytext mark them, read as a notebook's. A module without them has its top-level functions and classes for steps, the runs of statements between them, and its `if __name__ == "__main__":` block. A function's body counts where it's called. Command-line arguments, from argparse's `add_argument` and `sys.argv[n]`, are parameters.
- **It runs nothing:** it reads the notebook's JSON or the module's text and parses the code with `ast`, using the standard library only, so it imports none of the code's modules. A second import-linter contract forbids it numpy, pandas, protobuf, `importlib`, `runpy` and the importer and runner.
- **What it refuses:** a file that isn't an `.ipynb` or a `.py`, or is over 20 MB; a notebook that isn't nbformat 4, runs a kernel other than Python's, or nests its JSON more than 200 levels deep; and a module that isn't text in UTF-8 or the encoding it declares. Code nested too deeply to read is an issue, found before parsing: Pyodide's parser overflows its stack on a few thousand levels, which stops the runtime.
- **The code itself:** the analysis holds no code, so `read_code(filename, data, steps)` gives the source of the steps named, by the analysis's ids, or of every step, without their outputs: `{file, steps: [{id, kind, lines, source, truncated}], omitted}`. It reads what `analyze` refuses too, apart from a file over 20 MB or with a NUL byte: a notebook in nbformat 3 or for another kernel by its cells, and any other text, such as a CSV or a module in Latin-1, whole, as the step `file`. It gives at most 100 KiB of source, in the file's order: the step that passes it is cut at a line end, and the steps after it are named in `omitted`, to ask for again.
- **A project:** `analyze_project(filename, data)` reads a project uploaded as a zip and returns its overview, valid against `common/contracts/ai/project-analysis.json`: each file with its kind, size and title, whether it's an entry point or a test, the project's modules it imports and the files that import it, the packages it imports and the project's files its code names, then the packages its requirements files and `pyproject.toml` list, and what was left out. A file outside the tests is an entry point when it's a notebook, a `__main__.py`, or a module that runs something at its top level, such as a main block or a call. `analyze`, `read_code` and the command take `member`, a file's path in the zip (`--member`), and read that file as if it were uploaded alone, by the name `<zip>/<path>`.
- **A project's workbooks:** an `.xlsx` or `.xlsm` with a formula in a cell is of the kind `workbook`, an entry point that converts as a workbook uploaded alone does.
  One with no formulas stays `data`.
  `analyze_sheet`, `read_sheet` and `sheet_tables` take `member` too, and name a workbook's data files after it, without its folders in the zip.
- **A project's data files:** each file that the project's code reads, other than its code, gets a `dataFile`, where the import puts it in the workspace's data files: under the zip's name, at its path in the project without the project's folder, such as `sales_project/data/orders.csv`.
  A file over 20 MB, or compressed in a way the browser can't unpack, gets none.
- **What a project leaves out,** and never reads: hidden files and folders, such as `.git` and `.env`; generated ones, such as `__pycache__`, `__MACOSX`, `node_modules` and `*.egg-info`; virtual environments and installed packages, including any folder holding `pyvenv.cfg`; compiled files; links; encrypted files; paths outside the zip; and a second file with the same path.
- **A project's caps:** the zip is at most 20 MB, as any file is; it keeps at most 200 files once those are left out, unpacked to at most 100 MB in all; and a file of it over 20 MB is listed but not read. A file it reads that's compressed in a way Pyodide can't unpack, such as LZMA, is listed with an issue.
- **In the browser:** the Pyodide host serves them as `singleuser.RuntimeWorker/AnalyzeCode`, `ReadCode` and `AnalyzeProject`, in JSON text, and loads none of the file's packages for them (`singleuser/workers/pyodide-host`).

## Analysing a workbook

Converting an Excel workbook into a dagboard starts from an analysis of the workbook, which `bridge_core.analysis` makes without a model and without evaluating any formula. The conversion's agent reads the analysis, and asks for cells by range, instead of the whole workbook.

```bash
PYTHONPATH=common/workers/py python -m bridge_core.analysis model.xlsx > model.analysis.json
```

- **What it gives:** `analyze_sheet(filename, data)` returns a dict valid against `common/contracts/ai/sheet-analysis.json`. It splits each sheet into the parts a dagboard needs:
  - **tables:** constant cells under a header row, an Excel table's, or a range that formulas read, each written as a CSV data file that the dagboard's bricks read;
  - **inputs:** the constants that formulas read one by one, with their labels and a list validation's choices, and the defined names that hold a constant;
  - **formula groups:** a formula filled down, across or over a block, or an array formula, as one group with its range and its formula in its first cell, and a cell's own formula, each with what it reads and what reads it;
  - **outputs:** the groups nothing reads, and what the charts draw;
  - each group's values as Excel saved them, to check the dagboard against;
  - the charts, the defined names, each sheet's labels and merged cells, and issues: macros, links to other workbooks, volatile functions such as `NOW`, errors, formulas with no value saved, and parts it doesn't read, such as pivot tables.
- **The data it keeps back:** the analysis holds a table's first 10 rows and a group's first 10 values, with their sum, least and most, and `read_sheet(filename, data, ranges)` holds back the same cells: `{file, cells: [{cell, type, value, formula}], withheld, truncated}`, for ranges such as `Orders!A1:D20`, a sheet's name, a table's or a defined name, at most 2000 cells. `sheet_tables(filename, data)` gives each table's CSV, `[{path, text}]`, by the path its analysis names, such as `sales/Orders.csv`.
- **A CSV file**, given alone, reads as a workbook with one sheet that holds one table, both named after the file (`csvbook.py`), so its analysis has the table's columns and first 10 rows, and no inputs, formula groups or charts.
  It reads UTF-8, with or without a BOM, finds whether a comma, a semicolon or a tab parts the values, and reads numbers, booleans and ISO dates in their kinds.
  A project's CSV files stay its data, as `analyze_project` names them.
- **It evaluates nothing:** it reads the workbook's XML with the standard library only (`xlsx.py`, with the modules its docstring lists), as the import-linter contract for `bridge_core.analysis` requires, and Pyodide has no openpyxl. Formulas are read as tokens (`formula.py`): Excel's shared formulas are moved to each cell, and neighbours that hold the same formula in R1C1 form make a group.
- **What it refuses:** a file that isn't an `.xlsx` or `.xlsm`, or is over 20 MB; an `.xls`, an `.xlsb`, an OpenDocument spreadsheet and a password-protected workbook; a package that unpacks to over 512 MB, has an encrypted part or declares a document type; and a workbook of over 500,000 cells.
- **The last workbook is kept,** by its name and its bytes' hash, so the agent's later reads don't parse it again.
- **In the browser:** the Pyodide host serves the three as `singleuser.RuntimeWorker/AnalyzeSheet`, `ReadSheet` and `SheetTables`, in JSON text.

## Building a dagboard from one module

`split_module(filename, data)` (`onefile.py`) reads one Python module, `build_from_module`'s, without running it, and splits it into a dagboard's bricks and its plan.

- **The module:** imports, constants, helper functions and classes, and functions marked `@brick`, imported from `dagboard`, then the dagboard, a call a line: calls of the bricks, of the inputs and outputs imported from `dagboard`, and `tab(...)`, each assigned to a name or not.
- **The bricks:** each `@brick` function's code as a brick module, its entry point `handle`, with the imports, constants and helpers it reads, in the module's order, and its parameters' literal defaults as its `input_fixtures`.
  Each brick also gives its line, its parameters, and the keys of the TypedDict it returns where the module defines it.
- **The plan:** the nodes, each a brick's call, with its arguments by parameter, or a widget's, with its arguments as the module gives them, at its line; each argument a node's value, an output of it, or a literal.
  A brick's name alone is its call with no arguments, and `x.key` or `x["key"]` the output `key` of a brick that returns a TypedDict.
  Which widgets there are, and what their arguments mean, is the app's: it only reads that they come from `dagboard`.
- **What it refuses:** a line that can't become a node, such as a loop, or a call of a function that is neither a brick nor a widget, naming each line, and then what a module may hold.
- **The way back:** `join_module(data)` writes the module of a plan of the same shape, `{bricks: [{name, code}], nodes, tabs}`, so a dagboard built from a module can be changed as one.
  It writes each shared import and definition once, and refuses bricks that define a name differently.
- **In the browser:** the Pyodide host serves them as `singleuser.RuntimeWorker/SplitModule` and `JoinModule`, in JSON text.

## Scanning code before it's trusted

Bricks and dagboards from outside the workspace, such as a repo at a commit, open untrusted. `bridge_core.scan` checks their Python files with `ast` first, with no key and no network, so the trust dialog can show what each does and anything risky. It informs the user's decision: it never says code is safe.

```bash
PYTHONPATH=common/workers/py python -m bridge_core.scan path/to/repo --lock pyodide-lock.json > findings.json
```

- **What it gives:** `scan(files, modules)` takes the files by path, with their bytes or text, and returns a dict valid against `common/contracts/ai/code-scan.json`: each file's findings, each with a rule, a name, a line and a column, a message for the user and the hosts it contacts, and the hosts the files name. A first import scans every file, and an update the files its diff changes. `to_json()` writes it as the command does: the same files give the same bytes, and the same findings in CPython and in Pyodide.
- **The rules:**
  - `network`: requests, urllib, http.client, httpx, socket, pyodide.http, js.fetch and the like, with the hosts their URLs name when those are literals, and literal URLs given to other imported functions, such as pandas' `read_csv`;
  - `browser`: `js`, `pyodide.ffi` and `pyodide_js`, and `pyodide.code.run_js`;
  - `dynamic-code`: `eval`, `exec`, `compile`, `__import__` and importlib on arguments that aren't literals, code loaded from data (marshal, pickle, runpy), names looked up at run time, and long base64, hex, zlib, gzip, bz2, lzma or marshal literals;
  - `system`: subprocess, ctypes, `os.system` and the like, and files written, moved or deleted outside the temporary folder: anywhere but `/tmp` and what `tempfile` gives;
  - `unlisted-import`: modules that the standard library, the runtime's lock and the files themselves don't give;
  - `unreadable`: a file that isn't Python text, doesn't parse or nests too deeply, so it wasn't checked.
- **Hidden code:** what literals hand to `exec`, `eval` or `compile` is decoded, through base64, hex, zlib, gzip, rot13, joining and reversal, and scanned, at most 3 levels deep and 1 MiB decoded, and its findings are on the call's line.
- **The lock:** `modules` are the top-level modules the code may import besides the standard library and the files' own: `lock_modules(lock)` gives them from a Pyodide lock's packages, as `--lock` does, and the repo's own top-level modules go with them when only some of its files are given. Without it, imports aren't checked against a lock.
- **The managed environment:** `environment_modules(lock, environment, declared)` gives the modules of the environment's base and of the packages a library declares in its `pyproject.toml`'s `[tool.bricks]` packages, with what they depend on, and refuses a declared package off the allow-list.
  `--environment environment.json`, with `--lock` and one library's folder, checks the library as CI does: its code, but its tests and the modules its `browser-exclude` lists, against them, exiting with 1 for an import outside them.
  In a format-4 workspace, its code is its package's, in `logicbricks/python/<library>/`, and `pyenv.json` declares its packages and `browserExclude`.
- **It runs nothing:** it reads the files' text with the standard library only, so it imports none of their modules. A third import-linter contract forbids it numpy, pandas, protobuf, `importlib`, `runpy` and the importer and runner.

## Run

```bash
python3 -m venv .venv && . .venv/bin/activate && pip install --group dev   # pip 25.1 or later
python -m pytest
```

The tests:
- `test_importer.py`, `test_meta.py` and `test_encoder.py` cover those modules;
- `test_runner.py` and `test_syntax.py` cover the compute path and the syntax check, which faasd-worker's `handler_test.py` also runs through its gRPC servicer;
- `test_running.py` covers the runner's parts in `bridge_core.running` on their own;
- `test_encoder_vectors.py` runs the encoder vectors (`common/conformance`) against bridge_core in this Python, through the conformance runner's `bridge-core` target. It needs Node 22.13 or later, and is skipped without it. A check must fail exactly when faasd-worker's does: they share one list of known failures, `common/conformance/vectors/encoder/known/faasd-worker.json`;
- `test_import_contract.py` runs the three import contracts on sample packages and on `bridge_core`. `lint-imports` runs them by hand.
- `test_scan.py` runs `bridge_core.scan` on the fixtures in `tests/scan`: a case of each rule, code hidden in literals and handed to `exec`, and bricks that raise nothing. Every result is checked against the schema with jsonschema.
- `test_sheet.py` runs the workbook analysis on workbooks that `tests/workbooks.py` builds, as Excel writes them, with their saved values, and on the sample `tests/analysis/workbooks/sales.xlsx`, which `python tests/workbooks.py` writes, and whose expected analysis is beside it: after changing the analysis, write it again with the command in the test's docstring. Every result is checked against the schema with jsonschema, and the reader against openpyxl, which reads the workbooks it builds and writes one of its own.
- `test_analysis.py` runs `bridge_core.analysis` on notebooks and modules it builds, and on the samples in `tests/analysis/notebooks`, which were saved with their outputs from one Jupyter run, and in `tests/analysis/modules`. Each sample's expected analysis is beside it: after changing the analysis, write them again with the command in the test's docstring. Every result is checked against the schema with jsonschema. `test_read_code.py` reads the samples back step by step, and the files `analyze` refuses. `test_project.py` reads projects it zips, and `tests/analysis/projects/sales_project`, whose zip and expected overview `python tests/projects.py` writes again, with hidden, generated and environment files added to show what's left out.
- `test_importer_directory.py` imports a small library from a folder, as faasd-worker imports one when it starts, with a brick that imports another.
- `test_library.py` runs `bridge_core.library` on `tests/library`, a library the app calls `shapes`, whose package is `geo` and which leaves out `geo.web` for the browser. The monoserver's tests read the file it writes for it, `singleuser/monoserver/test/registry/shapes.json`: when `tests/library` changes, write that file again with the command above.
- `test_workspace.py` checks that `bridge_core.workspace`'s schemas are the app's, `common/contracts/schemas/`, and runs the cases in `common/contracts/test/fixtures/workspace-format.json`, which the app's readers run too. It converts `tests/library` to format 4 and checks that both describe the same bricks, with the same metadata and code.

### Under Pyodide

`npm run test:pyodide`, from the repo root, runs the same tests under Pyodide 314.0.7 in Node, and then the encoder vectors through the conformance runner's `bridge-core-pyodide` target (`common/workers/pyodide`). `test_encoder_vectors.py` and `test_import_contract.py` start processes, so they skip themselves there (`sys.platform == "emscripten"`), and `test_analysis.py`, `test_scan.py` and `test_sheet.py` skip their schema checks, since Pyodide has no jsonschema, and `test_sheet.py` its checks against openpyxl. Pyodide's `time` has no `tzset`, so its host sets the time zone before Python starts.
