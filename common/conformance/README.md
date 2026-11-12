# Conformance runner

Replays the mq-init fixtures that both editions share, in [`fixtures/`](fixtures), against a target and compares each answer with the recorded one. It also runs the [engine vectors](#engine-vectors) and the [encoder vectors](#encoder-vectors). One runner holds both editions to the same goldens: the single-user monoserver in process (its target lives in `singleuser/`, which `common/` can't import) and, through its API gateway, the multi-user stack.
Multi-user's HTTP target, the command that runs it, and its runs against a local or deployed stack are the multi-user side's, in its package `@microquant/conformance-http`.

The fixtures are read at run time. mq-init's `test.sh` stays the multi-user stack's own runner; this one does what it does, with the differences listed below.

## The fixtures

- **`fixtures/`** holds every mq-init fixture that isn't enterprise-only, each with all its files: the fixtures the single-user edition answers too.
- **It's their source of truth.** mq-init's own folder keeps a copy of each, for `test.sh`, beside multi-user's own fixtures, its `enterprise-only.json` and its `smoke.json`.
- **A change** to a shared fixture is made here, and copied to mq-init's folder: `npm run fixtures --workspace @microquant/conformance-http -- --write` does it, and that package's tests fail while the two differ.
- **The layout** is mq-init's, as its README describes: `<n>.req.<pkg.Service>.<Method>.json`, with the files below.

## Running it

From the repo root:

```
npm run conformance --workspace @microquant/conformance -- [options] [<fixture number>...]

  --target <name>          bridge-core or bridge-core-pyodide (default: bridge-core)
  --fixtures <dir>         the fixtures folder (default: common/conformance/fixtures)
  --skip-enterprise-only   skip the fixtures listed in <dir>/enterprise-only.json
  --smoke                  run only the fixtures in <dir>/smoke.json: see Smoke runs
  --vectors <set>          run the engine or encoder vectors instead: see below
```

With fixture numbers, only those run, as with `test.sh`'s further arguments, and a number with no fixture fails. Relative paths are taken from where `npm` was run. It logs to stderr as `test.sh` does, ends with the same summary line, and exits with 1 when a fixture fails (2 for bad arguments).
The bridge-core targets answer only the encoder vectors' calls: the fixtures run against the monoserver, in its tests, and against the multi-user stack.

## What it checks

As `test.sh` does (see mq-init's README):
- **Fixtures:** `<n>.req.<pkg.Service>.<Method>.json`, found and ordered as `test.sh` finds them, with the optional `<n>.resp.json`, `<n>.err.json` and `<n>.filter.jq`. A `"code": {"source": "<n>.req.<name>.py"}` in `function_code` or at the top is replaced by that file's text without its trailing newlines.
- **Pass rules:** an expected error must match the error, an expected response must match the response, and a fixture with neither must succeed.
- **Dagboards:** a `SimpleObjectStore/PutObject` that stores a dagboard must pass `DagService/Validate`, and each function node must list the inputs and outputs `FunctionService/GetFunction` gives for its brick. Nodes whose brick the target doesn't have are skipped.
- **Users:** every call is made as admin@microquant.io, or as the email in `<n>.user`.

The comparison rules are the same for every target:
- **Responses:** equal after `test.sh`'s normalisation: `mtimeUtc` and `computationUuid` are dropped at any depth, `items` lists are sorted by `name` and `results` lists by `id` (in jq's order), and keys are sorted.
- **Errors:** the same `code`, and the same `@type` and field names for each entry in `details`. The message text isn't compared.
- **Nothing else is normalised.** Unpopulated fields such as `"version": ""` stay, because the single-user target must match the gateway's protojson. Floats get no tolerance.
- **Filters:** a `<n>.filter.jq` runs through the `jq` on the PATH, as `jq -c -f`, before the comparison. Without `jq`, that fixture fails and says so.

Where it differs from `test.sh`:
- **Errors** are compared by code and detail keys, where `test.sh` compares the whole body.
- **Numbers** are compared by value, so `1.0` equals `1`, while jq 1.7 compares their text. `-0` and `0` still differ. Protojson writes 64-bit integers as strings, so no precision is lost.
- **Over HTTP,** the multi-user target retries and reads bodies as `@microquant/conformance-http`'s README says.

## Smoke runs

A smoke run checks a deployed stack, and can run again on every release.
`--smoke` runs only the fixtures in `smoke.json`, in the fixtures folder, each with the reason it's there.
They read what a seeded stack holds, and none creates or deletes anything, so the stack needs no reset between runs, unlike a full run.
The runner refuses a list that names a missing fixture, or a method that isn't a read: a Get, List or Find call, or a Compute, which stores nothing.
It takes no fixture numbers.
Multi-user's smoke runs, their list and the token they send are `@microquant/conformance-http`'s.

## Targets

A target takes `<pkg.Service>/<Method>`, a protojson body and a user, and resolves to a response or a gRPC error (`{code, message, details}`). It rejects with a `TargetFailure` when the call can't be made at all. A target without the enterprise features sets `skipsEnterpriseOnly`, so the fixtures in `enterprise-only.json` are skipped for it. A target that makes every call as one caller, whatever the user, such as the HTTP target with a token, names it in `caller`: the log shows it, and the fixtures with a `<n>.user` are refused. A target that can't run some methods yet, such as the monoserver before its store is served, implements `skipReason(method)`: the fixtures it gives a reason for are skipped, and the log lists each with its reason.

A package with targets of its own runs the same command with them, in a `Command`: its targets, the first of them the default, the options they take besides the runner's, as `parseArgs` reads them, with their lines in the help, and its fixtures folder. `read()` turns those options' values into what each target's factory gets, before the target is made: it throws a `UsageError` for a bad value, which exits 2.

```ts
import { type Command, main, TARGETS, UsageError } from '@microquant/conformance';

const command: Command<{ address?: string }> = {
  targets: { mine: ({ address, log }) => new MyTarget(address, log), ...TARGETS },
  options: { address: { type: 'string' } },
  help: '  --address <host:port>    where my target is',
  read: (values) => {
    if (values.address === '') throw new UsageError('--address needs an address');
    return { address: values.address as string | undefined };
  },
};
process.exitCode = await main(process.argv.slice(2), command);
```

`run(target, options)` runs the fixtures from code, for a test.

## Engine vectors

`vectors/engine/*.json` are DagService requests with fake bricks, each with every answer dagger gave it. dagger and single-user's TypeScript engine must both give one of those answers, so a change to either engine that changes an answer fails a shared test. They cover the TypeScript engine spike's 58 vectors, the cases in dagger's own tests that those miss, the edge cases of the comparison rules, and computes that name an earlier computation (Q-known), which must answer as they would without it.

### Running them against dagger

dagger runs them unchanged, through the API gateway and its handler, with fake bricks in place of faasd-central: `@microquant/conformance-http`'s README says how.

### A vector

```json
{
  "about": "What it pins. A vector that pins a likely dagger bug says so, so that a fix changes it on purpose",
  "tags": ["Q-scope"],
  "method": "mq.dag.DagService/Compute",
  "optimistic": false,
  "bricks": { "f/id": { "metadata": { "inputs": [], "outputs": [] }, "result": { "echo": true } } },
  "before": { "dag": { "nodes": {}, "arcs": [] } },
  "request": { "dag": { "nodes": {}, "arcs": [] }, "knownComputationUuid": "$before" },
  "answers": [{ "response": { "results": [] } }, { "error": { "code": 3, "details": [], "message": "..." } }]
}
```

- **`tags`:** the behaviour tags of the engines' known differences, such as Q-cycles or Q-passthrough. Optional.
- **`optimistic`:** false for a vector that needs strict typing. Optional: dagger types optimistically by default.
- **`bricks`:** the fake bricks the request uses, by function id. An id has the same brick in every vector, because `vector_bricks.py` serves them all at once. A brick has:
  - `metadata`: its `FunctionMetadata`, in protojson. Without it, `GetFunction` fails with NOT_FOUND.
  - `result`: what `Compute` answers, one of `outputs` (a `ValueMap`), `error` (a `wire_types` Error, as the brick's error), `echo: true` (the inputs it got, as its outputs: an empty `ValueMap` when it got none) or `rpcError` (the call fails with INTERNAL and this message). `logs`, faasd `LogEntry` messages, come with the outputs or the error. Without a `result`, `Compute` answers with neither outputs nor an error.

  A function id that no vector lists, such as `""`, fails both calls with NOT_FOUND and the message `no such function: <id>`.
- **`before`:** a request sent first on every run, with the same bricks, whose answer isn't compared. `"$before"` as the request's `knownComputationUuid` stands for that answer's `computationUuid`, so a vector can compute again from an earlier computation, as an edit or a refresh does. A run fails when `before` gets an error or no `computationUuid`. Optional.
- **`answers`:** dagger's answers through the gateway, in its protojson with unpopulated fields, normalised as the comparison normalises them. A vector has several when dagger's answer varies from run to run (Q-cycles, Q-alias, and which missing input an error names).

### Passing

A target passes a vector when each of its answers is one of the vector's, compared with the fixtures' rules: responses after test.sh's normalisation, errors by code and detail keys. A target that sets `deterministic` must also give the same one on every run.

A target that runs an engine itself, such as single-user's TypeScript engine's, implements `prepareEngine(setup)`. The runner calls it before each vector's calls with the vector's name, bricks and typing, and it resolves to why the target can't run the vector, which skips it, or to undefined. `runEngineVectors(target, options)` runs the vectors from a test.

### Not covered

Three kinds of dagger test have no vector, because no answer shows what they check:
- `TestComputeParallelization`: no more bricks run at once than the parallelization allows;
- `TestComputeAsyncStreamsEachResult`: ComputeAsync sends each result as its node finishes;
- `TestNodeLogsKeepsNewestEntries` and `TestNodeLogsCutsLongEntry`: the 64 KiB cap on a node's logs. It's in dagger's faasd executor (`handler/functions.go`), not its engine, so a target with in-process fake bricks never meets it.

## Encoder vectors

The encoder vectors pin what a bridge does at the edge of a brick: how it decodes a `wire_types.Value` into what a brick declaring a `type_system.DataType` receives, and how it encodes what the brick returns. They are data, so every bridge runs the same ones: faasd-worker over HTTP, bridge-core in CPython, bridge-core in Pyodide, and the R bridge in webR.

### Running them

The `bridge-core` and `bridge-core-pyodide` targets run them with no stack: see below. faasd-worker's runs, against a local stack, are `@microquant/conformance-http`'s.
The R bridge's run is a test: see [The R bridge](#the-r-bridge).
With vector names, only those run: `<file>/<name>`, or a file's name for all its vectors. A run takes a few seconds and can be repeated, since each checker brick is saved again under the same id. It exits with 0 when every check passes or is a known failure, and with 1 otherwise.

```
  --vectors encoder        run the encoder vectors instead of the fixtures
  --vectors-dir <dir>      the vectors folder (default: common/conformance/vectors/encoder)
  --known <file>           the bridge's known failures (default: <dir>/known/<bridge>.json)
```

### Vectors

Each file in `vectors/encoder` is a list of vectors:

```json
{
  "name": "floats",
  "about": "SERIES gives a pandas.Series for Python. With no index on the wire but a size, the index is a range. 0.1 goes as doubles, as in arrays, and NaN is a value.",
  "dataType": {"series": {"container": "SERIES"}},
  "wire": {"series": {"index": {"dimensions": [{"size": 3}]}, "values": {"doubles": {"items": [0.1, "NaN", 2.5]}}}},
  "native": {"kind": "series", "index": [{"range": 3}], "dtype": "float", "values": [0.1, "NaN", 2.5]}
}
```

- **`name`**, in kebab-case. The vector's id is `<file>/<name>`, such as `arrays/floats`.
- **`about`** says what the vector pins, and why.
- **`dataType`** is the type the brick declares, in protojson.
- **`wire`** is the `wire_types.Value`, in protojson. Values are compared after the same reading on both sides: unpopulated fields are dropped (but kept inside a oneof), int64s are strings, `float` fields are rounded to float32 (`double` ones, such as `doubles`' items, aren't), timestamps are in UTC and bytes in standard base64. A field the contract lacks is an error.
- **`native`** describes the value the brick sees, as below.
- **`only`**: `"decode"` or `"encode"`, for a vector that holds in one direction only, such as a time zone, which encoding drops.

Each vector makes two checks, unless it has `only`:
- **decode:** a brick declaring `dataType` gets `wire`, and must see `native`;
- **encode:** a brick declaring `dataType` returns `native`, and must send `wire`.

A vector without `wire` makes only the encode check, which passes when the bridge refuses to encode the value, as for an int over int64's maximum.

### Native descriptions

`native` describes a value in terms any language can build and check. It names Python's types, and each other language's bridge reads the same descriptions with its own types: R's are in [The R bridge](#the-r-bridge).

A **scalar** is `{"kind": <dtype>, "value": <value>}`, and a missing one is `{"kind": "none"}`. The dtypes, and how their values are written:

| dtype | Python | value |
|---|---|---|
| `float` | `float`, `numpy.float64` | a JSON number, or `"NaN"`, `"Infinity"`, `"-Infinity"`, `"-0"` |
| `int` | `int`, `numpy.int64` | a decimal string, so 64 bits survive JavaScript |
| `string` | `str` | a string |
| `bool` | `bool` | `true` or `false` |
| `timestamp` | `pandas.Timestamp`, `numpy.datetime64` | RFC 3339 with up to 9 fraction digits, and `Z`, an offset, or no zone for a naive one |
| `datetime` | `datetime.datetime` | as `timestamp`, with up to 6 fraction digits |
| `date` | `datetime.date` | `YYYY-MM-DD` |
| `bytes` | `wire_types_pb2.Any` | none: a scalar is `{"kind": "bytes", "typeRef", "value"}` and an element `{"typeRef", "value"}`, with the value in base64 |
| `object` | anything | in a container: each element is a scalar's description |

Containers hold elements of one dtype, with `null` for a missing one:
- **`list`**: `{"kind": "list", "dtype", "values"}`, a Python list; an empty one has dtype `object`;
- **`ndarray`**: `{"kind": "ndarray", "shape", "dtype", "values"}`, with the values flattened in C order;
- **`series`**: `{"kind": "series", "index", "dtype", "values"}`, a `pandas.Series`;
- **`dataframe`**: `{"kind": "dataframe", "index", "columns", "arrays"}`, with one `{"dtype", "values"}` per column;
- **`map`**, **`orderedmap`**, **`pairs`**: `{"kind", "dtype", "items"}`, with `[key, value]` items: a `dict`, a `collections.OrderedDict`, or a list of `(key, value)` tuples;
- **`multimap`**: the same, with a list of values for each key, a `dict` of lists.

On the wire, a missing element is in its array's null mask, `masked`. A series or dataframe holds a missing int or bool as `pandas.NA`, in the nullable `Int64` or `boolean` dtype, and a missing timestamp as `NaT`.

An index (`index`, `columns`) is a list of levels, one for each level of a `pandas.MultiIndex`. A level is `{"name"?, "dtype", "values"}`, or `{"name"?, "range": n}` for a `pandas.RangeIndex` from 0 to n.

Descriptions are compared after the same reading: ints as decimal strings, `-0` as `"-0"`, a time's fraction without trailing zeros and a zero offset as `Z`. A key or dtype the description lacks is an error, so a typo in a vector fails loudly.

### Checker bricks

The runner runs each check through two bricks it saves for the vector's type with `FunctionService/SaveTmpFunction`, and runs with `FunctionService/Compute`. Both are `src/encoder/checker.py` with a `handle()` after it:

```python
def handle(x: list[float, list[str]]) -> str:     # decode: what the brick receives, described
    return describe(x)

def handle(d: str) -> list[float, list[str]]:     # encode: the value the description describes
    return build(d)
```

The annotation is the one that declares the vector's `dataType` (`annotation()` in `src/encoder/checker.ts`), and the runner checks that the saved brick declares it. A brick's id is `_private/org.test.encoder_<direction>_<hash of its code>`. Nothing in faasd-worker changes for them.
A target whose bricks are in another language names its own checker bricks in its `checker` field, as the R bridge's does.

A type no annotation declares, such as `ORDEREDMULTIMAP`, can't have vectors yet.

### Known failures

`vectors/encoder/known/<bridge>.json` lists the checks a bridge fails today, each with the issue that tracks it:

```json
{"timestamps/timestamp-nanos": {"decode": "#323", "encode": "#323"}}
```

A known failure doesn't fail the run. A check that passes but is listed is reported, so the entry can go once the issue is fixed. An entry that names no check is an error. The bridge is faasd-worker's unless the target names another in its `bridge` field.

### What they pin

Some vectors pin the contract's limits, which a later version of the contract may change, rather than call them bugs:
- maps of floats are float32, since only arrays have doubles, so 0.1 in a map arrives as 0.10000000149011612;
- timestamps are UTC: a zone is dropped on encoding, and a naive time is encoded as UTC;
- a dataframe column holds one type, so a mixed column can't be encoded;
- an int outside int64 can't be encoded.

Not covered yet: a `datetime.datetime` with nanoseconds, which Python can't hold; an empty series with a zoned `DatetimeIndex`; a dataframe whose rows' MultiIndex isn't a full product; error values; a brick returning Python `bytes` rather than an `Any`.

### bridge-core in CPython

The `bridge-core` target runs the vectors against `common/workers/py`'s `bridge_core` in a local Python, with no stack:

```bash
CONFORMANCE_PYTHON=$PWD/common/workers/py/.venv/bin/python npm run conformance --workspace @microquant/conformance -- --vectors encoder --target bridge-core
```

- **The Python** is `$CONFORMANCE_PYTHON`, else `python3`, and needs bridge_core's dependencies: the virtualenv in `common/workers/py/README.md` has them. `bridge_core`'s own tests run the vectors this way.
- **How:** `src/encoder/bridge-core-target.ts` starts `src/encoder/bridge_core_host.py` in that Python, in UTC as the servers run bricks, and answers `SaveTmpFunction` and `Compute` as the server's function service does for a temporary brick: it keeps the brick's code, describes it with the bridge's `ExtractTmpFnMetadata` and runs it with `ComputeTmpFn`. It answers no other method, so it runs no fixtures.
- **Known failures:** faasd-worker's. faasd-worker runs bricks on bridge_core, so both targets share `known/faasd-worker.json`, and a fix to the encoder removes its entry once.

### bridge-core in Pyodide

The `bridge-core-pyodide` target runs the vectors against the same `bridge_core` in Pyodide, in the runner's own Node process, with no Python installed:

```bash
npm run fetch --workspace @microquant/bridge-core-pyodide   # once: Pyodide's packages
npm run conformance --workspace @microquant/conformance -- --vectors encoder --target bridge-core-pyodide
```

- **How:** `src/encoder/bridge-core-pyodide-target.ts` boots Pyodide with `@microquant/bridge-core-pyodide` (`common/workers/pyodide`) on its first call, loads `bridge_core_host.py` there, and calls its `answer()` for each request. It answers what the `bridge-core` target answers, in the same way.
- **Known failures:** the `bridge-core` target's, so the two give the same results.
- **Time zone:** it sets this process's `TZ` to UTC before Pyodide starts, as the servers run bricks, since Pyodide's Python takes its zone from Node then.

### The R bridge

The `r-bridge` target runs the vectors against the R bridge (`common/workers/r`) in webR, in the runner's own Node process:

```bash
npm run test:slow --workspace @microquant/conformance   # fetches webR once, then runs the vectors against it
```

- **How:** `src/encoder/r-bridge-target.ts` starts webR with `@microquant/r-bridge` on its first call, and answers `SaveTmpFunction` and `Compute` as the `bridge-core` target does, with the R bridge's `ExtractTmpFnMetadata` and `ComputeTmpFn`.
- **It runs in Vitest,** in `test/r-bridge-target.slow.test.ts`, and not from the command line, since Node alone can't import the contracts' generated code that the bridge uses.
- **Its checker bricks** are `src/encoder/checker.R`, then its parts in `src/encoder/checker/`, `describe.R`, `describe-containers.R`, `json.R` and `build.R`, in that order, with a `handle()` whose roxygen tags declare the vector's type (`rType()` in `src/encoder/r-checker.ts`). R holds several kinds of value the same way, such as a list and a series with a range index, both a vector, so the decode brick tells `describe()` the declared kind, and the scalar type that tells an int held as a double from a float.
- **Known failures:** `known/r.json`. They're what R can't hold, with bit64 and nanotime too: int64's smallest, which is integer64's `NA`, and an int outside int64 for a brick to return.

R's values for each description:
- **Scalars:** `float` is a double, `int` an integer, or bit64's `integer64` outside R's integers, `string` a character, `bool` a logical, `timestamp` and `datetime` a `POSIXct` in UTC, or a `nanotime` for a `timestamp` with nanoseconds, `date` a `Date`, and `bytes` a raw vector with a `"type_ref"` attribute. `none` is `NULL`, and a missing element `NA`.
- **`list`** is a vector, and **`ndarray`** an array.
- **`series`** is a vector for a range index, a named vector for one unnamed level of strings, and otherwise a `data.frame` of the index's levels and a `value` column, whose `"index"` attribute names the levels' columns.
- **`dataframe`** is a `data.frame`, with its rows' index, unless it's a range, as columns that its `"index"` attribute names.
  A column index of several levels is in its `"columns"` attribute, a list of each level's vector over the columns.
- **`map`**, **`orderedmap`** and **`pairs`** are named lists, and **`multimap`** a named list of vectors.

### Other bridges

A bridge reachable through a target's FunctionService, such as the monoserver's bridge-core, needs only a target and its own known-failures file. A bridge reached another way implements `EncoderBridge` (`src/encoder/bridge.ts`), whose `decode(dataType, wire)` and `encode(dataType, native)` resolve to a description or a wire value, and runs `runEncoderVectors(bridge)`.

## Tests

`npm test` runs the runner against a fake target with canned answers, so it needs no stack. The engine vectors run against a target that replays their own answers, and each is checked: it loads, has an answer, and lists the bricks its request uses, with one brick for each function id across the vectors. The encoder vectors run against a fake FunctionService that gives each vector's own answers, and the checker's `build()` and `describe()` run on every vector's native value when a Python with numpy and pandas is installed: `$CONFORMANCE_PYTHON`, else `python3`. With protobuf too, the bridge-core target runs the scalar vectors against bridge_core in that Python.
They need nothing outside `common/`: the checks that the runner agrees with `test.sh` itself, on mq-init's own fixtures, are `@microquant/conformance-http`'s.
`npm run test:slow` fetches webR, then runs the encoder vectors against the R bridge in it, which takes a few seconds.
