# Library checks

The default library's checks of the release that the app pins: its samples and its R libraries.
They read the release as the Pyodide host's build does, through `LIBRARY_RELEASE` ([the library's release](../workers/pyodide-host/README.md#the-librarys-release)), so they check each release that `singleuser/client/app/default-sources.json` pins against this app.
The libraries' repos check the rest of a release themselves, such as its Python tests and whether its version follows what changed since the previous tag.

## The samples

Every sample in the release's `dagboards/`:
- is a valid `dgb/1` dagboard of its title, which `index.json` lists, with its `.dgb` file;
- names only the library's bricks, by their relative reference, `<library>.<module.path>`;
- fits its bricks' API: each function node's inputs and outputs are its brick's, by `@microquant/model`'s brick API check, as the editor checks a dagboard when it opens;
- computes on the monoserver's Pyodide harness in Node (`@microquant/monoserver/node`), as the app's first run computes it, with no node failing, and with the release's answers in `answers/` for the bricks that call web APIs.

A sample's R bricks compute in webR, which the harness runs beside Pyodide.
No result is compared with a snapshot: the app keeps those, since they depend on its runtime too ([the app's samples](../samples/README.md)).
Every `.dgb` file is in the index, and every file in `answers/` answers a sample.

## The R libraries

Every R library of the release:
- passes its `tests/testthat/` tests in webR under Node, with its package code attached and its bricks in a folder its `brick()` helper reads, as the option `<name>.bricks` names it;
- tests each of its bricks, by `brick("<module.path>")`;
- is described by `@microquant/r-bridge`'s `describeBrick()`, which the app's build uses, as `describe()` in webR describes it.

webR has no testthat, so `src/testthat.R` stands in for it: `test_that()` and the `expect_` functions the libraries' tests use.
R's recommended packages, such as survival, MASS and nlme, are mounted on their first `library()` or `::`, as the webR host mounts them in the app, from the pinned files that `@microquant/webr-host/packages` downloads into the webR host's `.build/`, so the tests need `repo.r-wasm.org` the first time.

## Run

From the repo root:

```bash
npm test --workspace @microquant/library-checks           # the files, and the checks on libraries made for the tests
npm run test:slow --workspace @microquant/library-checks  # fetches webR, then the R libraries' tests in it
npm run test:pyodide                                      # builds the Pyodide host's assets, then this package's test:pyodide among the others
npm run test:pyodide --workspace @microquant/library-checks   # the API check and the compute, once the assets are built
```

Each run fetches the pinned releases first, once, as `npm run fetch:libraries` does.
`test:pyodide` takes the bricks' metadata from the libraries' descriptions, which the default sources' repos keep and the app lists their bricks from ([the host](../workers/pyodide-host/README.md#the-librarys-release)).

## Layout

- `src/samples.ts`: `LIBRARY_ROOT` and `SAMPLES_ROOT`, the release's libraries and samples; `readSamples()`, the samples and what's wrong with their files; `apiProblems()`, where a sample's nodes don't fit its bricks; and `describedBricks()`, the bricks' metadata in the libraries' files.
- `src/compute.ts`: `computeProblems()`, the nodes that the monoserver refuses or that fail.
- `src/r.ts` (`@microquant/library-checks/r`): `rLibraries()` and `runRTests()`, an R library's tests in webR; `src/testthat.R`, the stand-in for testthat.
- `test/samples.test.ts` (`npm test`), `test/r.slow.test.ts` (`npm run test:slow`) and `test/pyodide/samples.test.ts` (`npm run test:pyodide`).

## Rules

- **It checks the release that the app pins,** and nothing else: a change to a brick or a sample is made in its library's repo, and reaches these checks when a pin moves to its release.
- **It imports the app's packages,** the contracts, the model, the monoserver and the Pyodide host's `library`, and nothing from the libraries' folders.
