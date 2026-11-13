# The R bridge

R's counterpart of bridge-core's `meta`, `encoder` and `runner` (`common/workers/py`), so that an R brick is described, run and encoded as a Python brick is.
It holds the R code that webR loads, in `R/`, and the TypeScript a host uses to call it, in `src/`.
The host that runs it in the browser, beside the Pyodide host, is the webR host (`singleuser/workers/webr-host`).

| File | What |
|---|---|
| `R/json.R` | Writes JSON, protojson's way: int64s as strings, `NaN` and the infinities as strings, times in RFC 3339, bytes in base64 |
| `R/types.R` | Reads a brick's roxygen tags into the `type_system.DataType`s they declare |
| `R/decode.R` | What a brick receives for a `wire_types.Value`, by the type it declares |
| `R/encode.R` | The `wire_types.Value` that a brick's result gives, by its declared type or its R type, and its scalars |
| `R/encode-array.R` | A column's elements as a `wire_types.Array`, with its null mask |
| `R/encode-index.R` | A series' or a table's index, its ranges and levels |
| `R/encode-series.R` | A vector, an array or a data.frame as a series |
| `R/encode-dataframe.R` | A data.frame as a table |
| `R/encode-multimap.R` | A named list as a map |
| `R/run.R` | The bridge's calls' answers, and an overview of the files that hold the calls |
| `R/brick.R` | Loads a brick's code, and reads its inputs' types and defaults |
| `R/describe.R` | `describe()`: a brick's `FunctionMetadata` |
| `R/syntax.R` | `syntax()`: where a brick's code fails to parse |
| `R/compute.R` | `compute()`: runs a brick on its inputs, with its error or its results as the outputs |
| `R/log.R` | A call's log of what the brick writes, with its secrets masked, and its error's stack |
| `R/environment.R` | A call's env vars and working directory, put back after it |
| `R/library.R` | `attach_library()`: attaches an R library's package code |
| `src/wire.ts` | A `wire_types.Value` as the columns of R vectors that `decode.R` reads, since R doesn't read protobuf |
| `src/bridge.ts` | `RBridge`, which answers faasd-worker's methods for a temporary brick with the messages of `faasd.proto` |
| `src/roxygen.ts` | `describeBrick()`: a brick's metadata from its code alone, without R, as `describe()` in `R/describe.R` gives it |
| `src/roxygen/` | Its parts: the R expressions types and defaults are written in, the tags' types, the roxygen block, the defaults, and `handle()`'s formals |
| `src/library.ts` (`@microquant/r-bridge/library`) | `RLibrary`, an R library of bricks, and `libraryFile()`, the library file the app lists its bricks from |
| `src/description.ts` (`@microquant/r-bridge/description`) | Reads a package's DESCRIPTION without R or Node: its fields, and the packages its Depends and Imports require, with their versions, compared as R compares them |
| `src/library-files.ts` (`@microquant/r-bridge/library-files`) | `rLibraryOfFiles()`: an R library from its folder's files, by their paths, without R or Node, as a browser worker reads one from an archive |
| `src/read-library.ts` (`@microquant/r-bridge/read-library`) | Reads an R library from its folder, in Node, through `rLibraryOfFiles()`, and a format-4 workspace's, through `rLibraryOfWorkspace()` |
| `src/workspace.ts` (`@microquant/r-bridge/workspace`) | `rLibraryOfWorkspace()`: a format-4 workspace's R library from the workspace's files, checked against its `settings.json` and `renv.json` |
| `src/packages.ts` (`@microquant/r-bridge/packages`) | The R packages the bridge uses, pinned: bit64 and nanotime, with the ones R loads with them |
| `src/node.ts` | webR in Node, with the bridge loaded and its packages mounted, for the tests |
| `src/fetch.ts` | Puts webR and the bridge's packages in `.webr/` for them |

## Using it

`RBridge.start(session, source)` loads the bridge into a webR session, from `R/`'s files joined in `R_FILES`'s order.
Its functions live in `.mq_bridge` in R's global environment, apart from the bricks' own.
It answers three of the worker's methods (`common/contracts/src/runtime-worker.ts`):
- `extractTmpFnMetadata(request)`: the brick's `FunctionMetadata`;
- `computeTmpFn(request)`: the brick's `FunctionResponse`, with its outputs or its error, and its logs;
- `validateSyntax(request)`: resolves when the code parses, and rejects with `InvalidSyntax` where it doesn't.

A brick whose code fails to load rejects with `BrickImportError`, as bridge-core's runner raises it.
The bridge's own failures, such as a result it can't encode, reject with `BridgeError`, which faasd-worker answers as INTERNAL.

`attachLibrary(library)` attaches an R library's package code, which its bricks call, as `package:<name>` on R's search path, and again in place of the first.
A file that fails to load rejects with `BrickImportError`, naming it.

In Node, `startRBridge()` from `@microquant/r-bridge/node` starts webR from `.webr/` and loads the bridge.

## A brick

A brick is an R file that defines `handle()`, with roxygen tags above it:

```r
#' Scales prices
#'
#' Multiplies each price by a factor.
#' @param prices data.frame(numeric, index = POSIXct) The prices
#' @param factor numeric How much
#' @return series(numeric, index = POSIXct)
handle <- function(prices, factor = 2) {
  ...
}
```

- **Its doc** is the block's text before the first tag, then the text of each `@title`, `@description` and `@details`, a paragraph each, as roxygen reads them.
- **An input** is `@param <name> <type> <description>`. The type is the first word, with what its parentheses hold.
- **An input whose first word isn't a type,** as in roxygen's own `@param x The values`, or with no tag, is unknown, unless its default gives a type, as an unannotated Python input's default does.
- **A default** in `handle()`'s formals is the input's default value.
- **A default that uses another parameter,** as in `function(x, n = length(x))`, makes the input optional with no value: R computes it in the call, as it would with the argument left out.
- **The output** is `@return <type>`, and named outputs are `@return list(mean = numeric, label = character)`, for a brick that returns a named list.
- **`brick_kind`** and **`brick_secrets`** at the file's top level are a Python brick's: `brick_kind <- "link"`, and `brick_secrets <- c("TWELVEDATA_API_KEY")`.
- **`brick_cache <- "never"`** keeps the brick out of multi-user's cache, so that every compute runs it: set it on a brick that reads the clock, draws unseeded random numbers, or changes something outside itself.
  `"always"` caches it even where the runtime environment turns caching off, and leaving it out, or `"auto"`, keeps the environment's rule.

### Types

| Scalar | Type |
|---|---|
| `numeric`, `double`, `float` | FLOAT |
| `integer`, `int` | INT |
| `character`, `string`, `str`; `url`, `markdown`, `html` | STRING; URL, MARKDOWN, HTML |
| `logical`, `bool` | BOOL |
| `POSIXct`, `timestamp`; `datetime`, `datetime64`, `epoch`, `iso8601` | TIMESTAMP; DATETIME, DATETIME64, EPOCH, ISO8601 |
| `Date`, `date` | DATE |
| `raw`, `bytes` | BYTES |

| Container | Type |
|---|---|
| `vector(<scalar>)` | a series, LIST |
| `array(<scalar>)`, `matrix(<scalar>)` | a series, NDARRAY |
| `series(<scalar>, index = c(<scalar>, ...))` | a series, SERIES |
| `timeseries(<scalar>)` | a series, TIMESERIES, indexed by a time and two strings |
| `data.frame(<scalar>, ..., index = ..., columns = ...)` | a dataframe, with a type for each column |
| `list(<scalar>)`, `map(<scalar>)` | a multimap, MAP |
| `orderedmap(<scalar>)`, `multimap(<scalar>)`, `pairs(<scalar>)` | a multimap, ORDEREDMAP, MULTIMAP, ORDEREDMULTIMAP |

A container's arguments are optional: `vector` is a list of anything.

## Libraries

An R library of bricks is an R package, such as `rexamples`, in `userlibs/examples/r`:
- its `DESCRIPTION` gives its name, which the app calls it, and its version;
- its `DESCRIPTION`'s `Depends` and `Imports` declare the packages its bricks load, as `RLibrary`'s `packages`, which the webR host's managed R environment bounds;
- its `R/` files are its package code, which R collates as the `Collate` field says, or else in the C locale's order;
- each brick is a file under `inst/bricks/`, whose path with dots is its module path: `inst/bricks/ts/stl.R` is `ts.stl`.

A workspace keeps its R library:
- in format 3, in `r/` as one package, or in `r/<name>/`;
- in format 4, in `logicbricks/r/<library>/`, named by `settings.json`'s `library.r`, or else by its `library.python` when that's letters and digits alone.

`rLibraryOfFiles(files, where)` reads a library from its folder's files, by their paths from it, such as `DESCRIPTION` and `R/series.R`, as text or as UTF-8 bytes, and `readRLibrary(folder)` reads a folder on disk through it, so a folder and its files give the same `RLibrary`.
`RLibrary` is `@microquant/contracts/runtime-worker`'s, the shape a webR worker gets its libraries in with Start.

`rLibraryOfWorkspace(files, where)` reads a format-4 workspace's R library from the workspace's files, by their paths from its root, and `readWorkspaceRLibrary(folder)` reads a workspace on disk through it:
- the library's folder is read as `rLibraryOfFiles` reads one, so it's the same library, with the same bricks, as the same package in a format-3 workspace's `r/`;
- its DESCRIPTION's `Package` must be the library's name, since the app's ids name its bricks by it;
- where the workspace has a `renv.json`, the library's packages are its `packages`, which is what the app reads for the library's declaration;
- the DESCRIPTION stays, for R's own tools: where its `Depends` and `Imports` don't agree with `renv.json`, or its `Version` with `settings.json`'s `version`, the library still reads, and its `mismatches` say where.

The app lists a library's bricks without loading webR: `libraryFile()` writes the library's file when the app is built, with each brick's metadata from `describeBrick()`.
That reader reads less R than `describe()`, and throws `UnreadableBrick` on what it can't read:
- `handle()` is assigned at the start of a line;
- each default is a literal: a number, an integer such as `12L`, a string, `TRUE`, `FALSE`, `NULL` or an `NA`;
- `brick_kind`, `brick_secrets` and `brick_cache` are a string, `c()` of strings and a string;
- the brick gives no `input_fixtures`.

The library's checks compare it with `describe()` in webR for each brick ([the library's checks](../../../singleuser/library-checks/README.md)).

## Values

What a brick receives, and what it returns for each type:
- **Scalars** are vectors of one: double, integer, character, logical, `Date`, and `POSIXct` in UTC. EPOCH gives its seconds as a double, and ISO8601 its RFC 3339 text.
- **Missing** is `NULL` for a value and `NA` for an element. A scalar `NA` is sent as none, and an element `NA` in the array's null mask.
- **int64s** are integers, or bit64's `integer64` where one is outside R's integers.
  integer64's `NA` is int64's smallest, so a column holding that one is doubles instead, exact up to 2^53.
- **Times** are a `POSIXct`, which keeps microseconds for today's dates, or for a TIMESTAMP or DATETIME64 where one has nanoseconds a `POSIXct` can't hold, a `nanotime`, nanoseconds since 1970.
- **Bytes** are a raw vector, with their `type_ref` in its `"type_ref"` attribute, and a list of them in a container.
- **A LIST** is a vector, and an **NDARRAY** an array, row-major on the wire.
- **A SERIES** is a vector, when its index is a range, or a named vector, when it's one level of strings with no name. Any other index gives a `data.frame` of the index's levels and a `value` column, whose `"index"` attribute names the levels' columns.
- **A dataframe** is a `data.frame`, its columns named by the columns' index, with its rows' index, unless it's a range, as columns that its `"index"` attribute names. A level with no name is `index`, or `level_<i>` among several, as pandas' `reset_index()` names it, and is sent with no name. A column index of several levels has its names joined with `.`, and the data.frame's `"columns"` attribute holds the levels: a list of vectors, named as the rows' levels are, with each column's value of each level.
- **A map** is a named list, with the last value for a repeated name, an ordered multimap a named list that repeats names, and a multimap a named list of vectors.

A brick returns the same, and also:
- **an `integer64`** as ints, and **a `nanotime`** as times, to the nanosecond;
- **factors** as strings;
- **a `data.frame`'s own row names** as its rows' index;
- **a `data.frame`'s matrix or data.frame column,** as `aggregate()` gives for a function that returns several numbers, as a column for each of its own, named as `data.frame()` names them, such as `len.mean` and `len.sd`; one of a single column, as `scale()` gives, keeps its name;
- **a `data.frame` whose `"columns"` attribute no longer fits its columns,** such as after a brick drops one, by its names alone;
- **a condition** as an error value;
- **R's own type** where it declares none: a vector of one is a scalar, a longer one a list, a named one a series, a matrix an ndarray, and a named list a map.
- **an output per name** for a result that is a named list and declares no type, as bridge-core gives one per key of a dict; declared as one output, such as `@return list(numeric)`, it is a map.

A map has no null mask, so an `NA` in a map of numbers goes as NaN, and in one of dates or times with no value. A map of text, integers or logicals with an `NA` fails, as bridge-core refuses such a dict, since its `NA` would arrive as `""`, `0` or `FALSE`.

Doubles go as floats when every one fits a float32, and as doubles otherwise, as encoder.py sends them.

## Running

- **An R error** is the node's, code 2: `Error in <call>: <message> (line <n> in <function>)`, cut to 300 characters, with the stack trace of the brick's own lines in Python's format, so that the app shows both alike.
- **Logs:** each line that `print` and `cat` write is a STDOUT entry, and each `message` and `warning` a STDERR one. They come with the outputs, and with an error only when the request's `with_stdouterr` is set, as in bridge-core.
- **Env vars** are set for the call, and after it every env var is put back as it was, so that one a brick sets, such as `TZ`, doesn't reach the next brick. So is every env var after `describe()`, which runs the brick's top level too. The values of secure ones are masked in the error and the logs, URL-encoded too.
- **An abort:** webR's `interrupt()` stops the call, and `computeTmpFn` rejects with `Interrupted`. The bridge catches the interrupt, which a non-interactive R would quit at, so the session runs the next call.
  R takes an interrupt where it next checks for one, which can be in the bridge's own code that puts back the call's sinks, env vars and working directory, so the catch puts them back as they were before the call, and closes the connections the call opened.
- **Connections** that a brick leaves open, such as a `file()` it never closes, are closed after its call. R's collector would otherwise close them during a later brick, warning "closing unused connection" in that brick's logs.
- **A syntax check** is `parse()`'s: `SyntaxError at line <l>, column <c>: <message>`, as `bridge_core.syntax` says it.
  The column is the character's on its line, from 1, which the editor marks, where R's parser counts a tab as reaching the next multiple of 8.
  The end of input, where an unclosed brace or parenthesis leaves the code, is placed just after the code's last token, since R gives it on the line after the last.

## Tests

From the repo root:

```bash
npm test --workspace @microquant/r-bridge             # wire.ts, roxygen.ts and the libraries, without webR
npm run test:slow --workspace @microquant/r-bridge    # fetches webR, then runs the bridge in it under Node
```

- **webR:** `npm run fetch --workspace @microquant/r-bridge` puts webR 0.6.0 (R 4.6.0) in `.webr/`, from npm's registry, and does nothing on later runs.
- **It checks** the tarball's SHA-256, pinned in `src/fetch.ts`, and unpacks only what runs R (about 46 MB). It needs `curl` and `tar`.
- **The bridge's packages** go in `.webr/packages/`, from webR's package repository, each checked against the SHA-256 that `src/packages.ts` pins, and `startWebR()` mounts them, as the webR host mounts them from its assets.
- **Nothing is downloaded** while the tests run.
- **The encoder vectors** run against the bridge in `common/conformance`'s slow tests, with R's checker bricks ([common/conformance/README.md](../../conformance/README.md#the-r-bridge)).

## Rules

- `R/` uses base R, and only the packages `src/packages.ts` names, through `pkg::fn` and only for the values base R can't hold, since the webR host mounts a package the first time R reaches it.
- A brick's code runs in its own environment, whose parent is R's global one, so it finds the libraries attached on R's search path.
