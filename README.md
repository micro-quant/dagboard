# dagboard.ai

**Build intelligible data apps by assembling code bricks, in your browser.**

Tell the AI what you want to see, or bring a notebook, a Python script or a spreadsheet, and get a data app built from Python and R bricks that run in your browser.
There's nothing to install and no account to create.

👉 **Try it at [dagboard.ai](https://dagboard.ai).**

This repository holds dagboard.ai's source: the app, the website and its docs.
The libraries of bricks it runs by default, and its sample dagboards, are in their own repos, [brickutils](https://github.com/micro-quant/brickutils) and [samples](https://github.com/micro-quant/samples), whose releases `singleuser/client/app/default-sources.json` pins.

## What is a dagboard?

A dagboard is a data app built by assembling bricks.

- **Input Bricks** take values: a date range, a ticker, a slider, a file.
- **Logic Bricks** compute. Each is a plain Python or R function that you can open, read and change.
- **Link Bricks** are Logic Bricks that fetch data: a CSV or Parquet file, or a public API.
- **Viz Bricks** show the results: line charts, heatmaps, tables and more.

Under the hood, every dagboard is a graph of bricks, a DAG, hence the name.
When you change an input, only the bricks downstream of it run again, and the others keep their results.

## How it works

- **Python runs in your browser,** in the page, with pandas, NumPy, SciPy, statsmodels and scikit-learn, through [Pyodide](https://pyodide.org).
- **R runs in your browser too,** through [webR](https://github.com/r-wasm/webr).
- **Your work stays in your browser's storage.**
  Nothing is uploaded unless you choose to: export it, or keep it in a folder or a Git repo you pick.
- **The assistant uses your own AI key,** and the app sends your prompts only to the AI provider you pick.
- **It works offline** once it has loaded.

## What's here

| Folder | What |
|---|---|
| `singleuser/client/app` | The React app |
| `singleuser/client/backend-worker`, `singleuser/monoserver` | The app's backend, which runs in a Web Worker and keeps your data in IndexedDB |
| `singleuser/workers/pyodide-host` | The Pyodide workers that run Python bricks |
| `singleuser/workers/webr-host` | The webR workers that run R bricks |
| `singleuser/samples` | The sample dagboards and their saved results |
| `singleuser/site` | The dagboard.ai website and its docs |
| `singleuser/mcp` | dagboard.ai for AI apps, through MCP |
| `singleuser/dev` | `npm run su`, which runs all of it locally |
| `common` | The packages the app builds on: the UI, the widgets, the contracts, and the Python and R bridges that run bricks |

## Build and run

With Node 22.13 or later, from this folder:

```bash
npm ci
npm run su        # the app on http://localhost:5173/
```

The app runs without building the Python assets, but no brick does until they're built.
They need CPython 3.14, whose bytecode Pyodide runs: `npm run su -- assets`.
[`singleuser/dev/README.md`](singleuser/dev/README.md) lists every mode, such as the release build, the site and the browser tests, and what each needs.

To check a change, as the CI does:

```bash
npm run typecheck
npm run lint
npm test
```

The CI's fast suite, `.github/workflows/ci.yml`, also builds every package and runs the Python bridge's tests and buf's checks of the protos.
It also scans the repo for what a public repo must not hold: `npm run check:hygiene`, for private names, and gitleaks, for secrets, with `common/workspace/gitleaks.toml`.
`npm run lint` checks the licences of the packages the repo installs and pins, and that comments, docs and test names cite no issue, plan step or dated decision.
Its slow suite, `.github/workflows/ci-slow.yml`, runs on `aimain`: the app's browser tests, `npm run test:pyodide`, the libraries' tests under Pyodide and the tests marked slow.
Among them are the library's checks, in `singleuser/library-checks`: every pinned sample fits its bricks and computes, and the pinned R libraries' tests pass in webR.

## Licence

dagboard.ai is licensed under the [Apache License 2.0](LICENSE), except for the logos' files, as [NOTICE](NOTICE) says.
The third-party software it includes, and their licences, are in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).

## Trademarks

"Dagboard" and "microQuant", and their logos, are trademarks of microQuant.
They aren't covered by the licence.
You may use, change and share the code under the licence, but not the names or the logos for your own product: a fork needs its own name and logo.
The logos' files are in this repository so that dagboard.ai builds as it ships, and the licence doesn't apply to them.

## Contributing

Pull requests are welcome.
Contributions are accepted under a Contributor License Agreement (CLA), which you sign once, when you open your first pull request.
For a larger change, open an issue first, so that we can agree on the approach before you start.

## Security

Please don't report a vulnerability in a public issue.
Report it privately through this repository's [Security tab](../../security/advisories/new) ("Report a vulnerability"), and we'll answer there.

## Code of conduct

This project follows the [Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/), version 2.1.
By taking part, you agree to follow it.
