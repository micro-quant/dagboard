# Samples

The sample dagboards of the single-user app: each of the default library's samples with the snapshot its first compute gives, which the app's build packs as bundles for the gallery to import. A sample opens from its snapshot at once, while Python loads behind it.

## Run

From the repo root:

```bash
npm ci && npm run typecheck && npm run lint && npm test
npm run test:pyodide                              # records every snapshot again, and fails on any difference
npm run record --workspace @microquant/samples    # writes the snapshots
```

`test:pyodide` and `record` run on Pyodide in Node, on the monoserver's harness (`@microquant/monoserver/node`), whose workspace reads the libraries from the default sources' repos, as the app's does, on a fake GitHub that serves the library's release with each Python library's description, and need the Pyodide host's assets ([the host](../workers/pyodide-host/README.md#the-assets)): the root's `npm run test:pyodide` builds them first, and runs this package's last. Both run in `TZ=America/New_York`, and the bricks in UTC.
A sample's R bricks run on webR in Node beside Pyodide, which both fetch first (`npm run fetch --workspace @microquant/r-bridge`).
A sample whose bricks call a web API gets the answers recorded with its snapshot, in the library's `answers/`, since Pyodide in Node can't reach the network and the API's data changes.
`record` sends each request that has no answer, so it needs those hosts, and keeps the answers each sample was given: delete a sample's answers to record them again.

## The samples

The samples are the default library's: their dagboards, their index and the web answers recorded for them are in the samples' repo, `micro-quant/samples`, in `dagboards/` and `answers/`, which its releases carry.
This package reads them from the release, through the Pyodide host's `build/library.ts` ([the library's release](../workers/pyodide-host/README.md#the-librarys-release)), and keeps their snapshots, which depend on the app's runtime too.

## Layout

- `snapshots/<file>.json`: each sample's recorded `mq.dag.DagResults`, nodes in id order, without the run's computation ids and the bricks' logs, which differ on every run. Written by `record`, never by hand.
- `src/index.ts` (`@microquant/samples`): `SAMPLES`, the library's index, which it imports for the app's pages from a copy of the release's `dagboards/index.json`, `src/index.json`.
  `npm run pin` writes the copy when it pins the samples' release, and `npm test` checks it against the release's.
  The gallery shows a section per category, in `CATEGORIES`' order, with Finance last (`sampleSections`), and the home's row mixes the categories (`mixedSamples`).
- `src/record.ts`: `recordSnapshot()`, which validates a dagboard on a monoserver (its DAG, and its panels' widgets and default values), computes the first run's request as ui-core sends it (the DAG, with the dagboard's `defaultValues` as output fixtures), fails on any node error, and gives the snapshot's bytes.
- `src/pack.ts` (`@microquant/samples/pack`): packing, with no Python. `packSample()` writes a sample's bundle in format v1 from its dagboard and snapshot, with the monoserver's `writeBundle` and its runtime lock: the dagboard, described by its line and credit and tagged with its tags, and its snapshot. `packIndex()` writes `index.json`, the index with each sample's bundle name, and its picture's name and chart, and `packFolder()` gives the app's whole `samples/` folder, with each sample's picture, `<file>.svg`.
- `src/files.ts` (`@microquant/samples/files`): where each sample's files are: its dagboard and answers in the library's release, and its snapshot here. Node loads it as it is, for the site's build and the app's browser tests.
- `src/dagboards.ts` (`@microquant/samples/dagboards`): `readDagboard()`, a sample's dagboard with the app's brick ids, `_root.lib/<library>/<module.path>`, for the library's relative references, and `dagboardText()`, its file's text.
- `src/bricks.ts` (`@microquant/samples/bricks`): `libraryBricks()`, the library bricks a dagboard names, and `missingBricks()`, those the samples name that the libraries' files don't describe.
- The pictures are drawn by `dagboardPreview()`, in `@microquant/app-shell`'s `src/preview.ts` with its tests, since the app draws each dagboard's with it too.
- `test/samples.test.ts` (`npm test`): the index matches the files; every snapshot node is in its DAG and has results; each bundle is at most 512 KiB and reads back with its snapshot; it imports into a workspace on a fake IndexedDB with its snapshot; and each sample has a picture of at most 8 KiB, with no text, image or script.
- `test/pyodide/snapshots.test.ts` (`npm run test:pyodide`, and `npm run record`, with `RECORD=1`, which writes each `.dgb` file again too): each sample recorded again, which must match its committed snapshot byte for byte.

## Changing a sample

Change its `.dgb` file in the samples' repo, as its `dagboards/README.md` says, and release it there.
Then pin that release here, `npm run pin -- examples <tag>`, run `npm run record --workspace @microquant/samples`, and check the change in the snapshot.
A brick change that alters a sample's results fails CI's `pyodide` job until its snapshot is recorded again.
A new sample needs its entry in the library's `index.json`, its `.dgb` file there, and its snapshot here.

## In the app

The app's Vite plugin (`singleuser/client/app/vite/samples.ts`) serves `samples/index.json`, `samples/<file>.zip` and `samples/<file>.svg` under the app's base in dev, and writes them to `samples/` in the build, with the app's version as each bundle's build.
It packs the samples of the samples' default source: its index and dagboards, which `packFolder()` takes with the folder that holds them and the libraries their bricks are of, with the snapshots here, and it fails on a sample that has none.
`parseSampleIndex()` checks such an index.
`test:pyodide` fails when a sample names a library brick that the libraries' descriptions don't list, before its snapshot does.
The app's gallery and home show the index's cards, with the pictures, and `/samples/<file>` imports a sample's bundle and opens it ([the app](../client/app/README.md#samples)).
