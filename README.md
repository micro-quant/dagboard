<h1 align="center">
  <a href="https://dagboard.ai/?ref=github">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="singleuser/client/app/public/logo-dark.svg">
      <img src="singleuser/client/app/public/logo-light.svg" alt="dagboard.ai" width="281" height="56">
    </picture>
  </a>
</h1>

<h3 align="center">Build intelligible apps by assembling code bricks.</h3>

<p align="center">Turn a notebook, script or spreadsheet into a data app that runs in your browser.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Licence: Apache-2.0"></a>
  <a href="https://github.com/micro-quant/dagboard/releases/latest"><img src="https://img.shields.io/github/v/release/micro-quant/dagboard?label=release&amp;filter=!app/*" alt="Latest release"></a>
  <a href="https://github.com/micro-quant/dagboard/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/micro-quant/dagboard/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://discord.gg/JAra84ZFuR"><img src="https://img.shields.io/badge/Discord-join%20us-5865F2?logo=discord&amp;logoColor=white" alt="Discord"></a>
</p>

<!--
  DEMO GIF PLACEHOLDER: the demo GIF goes here, once it's recorded.
  - What it shows, in 15 to 20 seconds that loop: a notebook dropped into dagboard.ai becomes a dagboard of bricks; changing an input updates the charts; opening a brick shows its plain Python.
  - Its size: 800 pixels wide, recorded at twice that, about 12 frames a second, and under 5 MB.
  - Its file: .github/readme/demo.gif, which nothing builds or ships.
  Replace this comment with:
  <p align="center"><img src=".github/readme/demo.gif" width="800" alt="A notebook becomes a dagboard in dagboard.ai: its code becomes Python bricks, changing an input updates the charts, and each brick opens as plain Python, all in the browser."></p>
-->

<p align="center">
  <a href="https://dagboard.ai/?ref=github"><strong>Try it in your browser</strong></a>
  &nbsp;·&nbsp;
  <a href="https://dagboard.ai/samples/co2-at-mauna-loa?ref=github"><strong>Open a sample</strong></a>
</p>

- **It runs in your browser.**
  Python and R run in the page, so there's nothing to install and no account to create.
- **Every number traces to readable Python or R.**
  Each step of an app is a plain function that you can open, read and change.
- **It's open source, and your data stays yours.**
  Your work stays in your browser's storage, unless you choose to export it or keep it in a folder or a Git repo you pick.

Tell the AI what you want to see, or bring a notebook, a Python script or a spreadsheet, and get a data app built from Python and R bricks.

## Quick start for developers

With Node 22.13 or later, as `package.json`'s `engines` says, from this folder:

```bash
npm ci && npm run su        # the app on http://localhost:5173/
```

The app runs without building the Python assets, but no brick does until they're built.
They need CPython 3.14, whose bytecode Pyodide runs: `npm run su -- assets`.
[`singleuser/dev/README.md`](singleuser/dev/README.md) lists every mode, such as the release build, the site and the browser tests, and what each needs.

## How it works

A dagboard is a data app built by assembling bricks.

- **Input Bricks** take values: a date range, a ticker, a slider, a file.
- **Logic Bricks** compute.
  Each is a plain Python or R function that you can open, read and change.
- **Link Bricks** are Logic Bricks that fetch data: a CSV or Parquet file, or a public API.
- **Viz Bricks** show the results: line charts, heatmaps, tables and more.

Under the hood, every dagboard is a graph of bricks, a DAG, hence the name.
When you change an input, only the bricks downstream of it run again, and the others keep their results.

This is the DAG of the [CO2 at Mauna Loa](https://dagboard.ai/samples/co2-at-mauna-loa?ref=github) sample, simplified:

```mermaid
flowchart LR
  csv["read_csv<br/>Link Brick"] --> ts["convert_to_ts<br/>Logic Brick"] --> clean["series.filter"]
  months[/"Change over (months)<br/>Input Brick"/] --> change["timeseries.change"]
  clean --> change --> changeChart(["Change over the months chosen<br/>Viz Brick"])
  clean --> byYear["month_by_year"] --> byYearChart(["Each month by year"])
  ts --> co2Chart(["CO2 since 1958"])
  co2Chart -- "a range you drag" --> decompose["seasonal_decomposition"]
  clean --> decompose
  decompose --> trendChart(["Its trend"])
  decompose --> cycleChart(["Its seasonal cycle"])
```

Change the months, and only `timeseries.change` and its chart run again.
A chart can be an input too: drag across the CO2 chart, and `seasonal_decomposition` decomposes the range you picked.

- **Python runs in your browser,** in the page, with pandas, NumPy, SciPy, statsmodels and scikit-learn, through [Pyodide](https://pyodide.org).
- **R runs in your browser too,** through [webR](https://github.com/r-wasm/webr).
- **Your work stays in your browser's storage.**
  Nothing is uploaded unless you choose to: export it, or keep it in a folder or a Git repo you pick.
- **The assistant uses your own AI key,** and the app sends your prompts only to the AI provider you pick.
- **It works offline** once it has loaded.

## What's in the repo

| Folder | What |
|---|---|
| `singleuser/client/app` | The React app |
| `singleuser/client/backend-worker`, `singleuser/monoserver` | The app's backend, which runs in a Web Worker and keeps your data in IndexedDB |
| `singleuser/workers/pyodide-host` | The Pyodide workers that run Python bricks |
| `singleuser/workers/webr-host` | The webR workers that run R bricks |
| `singleuser/samples` | The sample dagboards' saved results, which the app's build packs |
| `singleuser/site` | The dagboard.ai website and its docs |
| `singleuser/mcp` | dagboard.ai for AI apps, through MCP |
| `singleuser/claude-plugin` | dagboard.ai as a Claude plugin, which runs `singleuser/mcp`, with the repo's marketplace in `.claude-plugin/` |
| `singleuser/dev` | `npm run su`, which runs all of it locally |
| `singleuser/library-checks` | The checks that every pinned sample computes, and that the pinned R libraries' tests pass in webR |
| `common` | The packages the app builds on: the UI, the widgets, the contracts, and the Python and R bridges that run bricks |

The default libraries have their own repositories, which test them and publish their releases: [brickutils](https://github.com/micro-quant/brickutils), the standard bricks, and [samples](https://github.com/micro-quant/samples), the example bricks in Python and R and the sample dagboards.
The app takes them from the releases that `singleuser/client/app/default-sources.json` pins.

## Contributing

Pull requests are welcome.
Contributions are accepted under a Contributor License Agreement (CLA), which you sign once, when you open your first pull request.
For a larger change, open an issue first, so that we can agree on the approach before you start.
The issues labelled [good first issue](https://github.com/micro-quant/dagboard/labels/good%20first%20issue) are small and self-contained, a good place to start.

### Checking a change

From the repo's root, as the CI does:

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

### Security

Please don't report a vulnerability in a public issue.
Report it privately through this repository's [Security tab](../../security/advisories/new) ("Report a vulnerability"), and we'll answer there.

### Code of conduct

This project follows the [Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/), version 2.1.
By taking part, you agree to follow it.

## Trademarks

"Dagboard" and "microQuant", and their logos, are trademarks of microQuant.
They aren't covered by the licence.
You may use, change and share the code under the licence, but not the names or the logos for your own product: a fork needs its own name and logo.
The logos' files are in this repository so that dagboard.ai builds as it ships, and the licence doesn't apply to them.

## Licence

dagboard.ai is licensed under the [Apache License 2.0](LICENSE), except for the logos' files, as [NOTICE](NOTICE) says.
The third-party software it includes, and their licences, are in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
