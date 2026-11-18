# The bridges

The code between a DAG engine and a brick's own code: it imports or loads a brick, describes it from its signature, runs it on a request, and encodes what it returns as the shared protos' values.
The Python and R bridges do the same for their language, so a brick is described, run and encoded the same way whichever language it's written in.

| Folder | What | Where it runs |
|---|---|---|
| [`py`](py/README.md) | bridge-core, the Python package `bridge-core` (`bridge_core`): imports, describes, runs and encodes Python bricks | CPython, in the multi-user edition's Python worker, faasd-worker, and Pyodide in the browser, in the app's Pyodide hosts, with the same code in both |
| [`pyodide`](pyodide/README.md) | `@microquant/bridge-core-pyodide`: Pyodide with bridge-core ready to import, which runs bridge-core's tests and a brick library's under Pyodide, and fetches Pyodide's packages for the Pyodide host's assets | Pyodide in Node, so the code that the browser runs is tested where it will run |
| [`r`](r/README.md) | `@microquant/r-bridge`: R's counterpart of bridge-core, the R code that describes, runs and encodes R bricks, and the TypeScript a host calls it with | webR, R compiled to WebAssembly, in the browser, in the app's webR hosts, and in Node for its tests |

The hosts that run the bridges in the browser, the Pyodide host and the webR host, are in `singleuser/workers`.

## Test

From the repo root:

```bash
npm run test:pyodide --workspace @microquant/bridge-core-pyodide   # bridge-core and the library runner under Pyodide
npm run test:slow --workspace @microquant/r-bridge                 # the R bridge in webR under Node
```

bridge-core's own tests run in CPython, from `common/workers/py`, with pip 25.1 or later:

```bash
python3 -m venv .venv && . .venv/bin/activate && pip install --group dev
python -m pytest -m "not slow"
```

Each bridge's README has the rest of its commands.
