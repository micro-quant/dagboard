# dagboard.ai

**Build intelligible apps by assembling code bricks.**

Turn a notebook, script or spreadsheet into a data app that runs in your browser.

Tell the AI what you want to see, or bring the code or workbook you already have, and get an app built from Python and R bricks, each one a function you can open and read.
There's nothing to install and no account to create.

👉 **Try it at [dagboard.ai](https://dagboard.ai).**
Open a sample, or describe what you want, and you have a working app in a minute.

## What is a dagboard?

A dagboard is a data app built by assembling bricks.

- **Input Bricks** take values: a date range, a ticker, a slider, a file.
- **Logic Bricks** compute. Each is a plain Python or R function that you can open, read and change.
- **Link Bricks** are Logic Bricks that fetch data: a CSV or Parquet file, or a public API.
- **Viz Bricks** show the results: line charts, heatmaps, tables and more.

Under the hood, every dagboard is a graph of bricks, a DAG, hence the name.
When you change an input, only the bricks downstream of it run again, and the others keep their results.
You can always see the graph, and follow how each result is made.

## What you can do with it

- **Describe it.**
  Say what you want, such as "a forecast of next quarter's revenue by region from my sales CSV, with a what-if slider for price".
  The assistant creates only the bricks you need and assembles the app.
- **Bring what you already have.**
  Drop in a Jupyter notebook, a Python script, a project's zip, an Excel workbook or a CSV file, or give a public GitHub repo's URL, and it becomes a dagboard: Logic Bricks for its logic, inputs for its parameters, and charts and tables for its results.
  You review the result before anything is saved.
- **Start from a sample.**
  Finance, science, sport, health, operations, energy and more.
  Each opens with its results, and is then yours to change.
- **Code it yourself.**
  Write your Logic Bricks in Python in the app's editor, with or without the assistant, or in R, with roxygen tags for their inputs and outputs.
  R and Python bricks wire together in one dagboard.
- **Share it.**
  Keep your workspace in a folder or a git repo on GitHub or GitLab, and share a dagboard by its link, which opens it in the app.
  Print a dagboard as a PDF report, and export your whole workspace as a bundle that the app opens in any browser.

## How it works, and what stays private

- **Python runs in your browser,** in the page, with pandas, NumPy, SciPy, statsmodels and scikit-learn, through [Pyodide](https://pyodide.org).
- **R runs in your browser too,** through [webR](https://github.com/r-wasm/webr), with base R and the recommended packages MASS, Matrix, lattice, nlme and survival.
  It downloads the first time an R brick runs, so Python-only dagboards don't wait for it.
  There's no server to set up and nothing to install.
- **Your work stays in your browser's storage.**
  Nothing is uploaded unless you choose to: export it, or keep it in a folder or a Git repo you pick.
- **Your own AI key.**
  The assistant answers with your key, from the AI provider you pick, and the app sends your prompt, the files it reads and your bricks' results from your browser to that provider only.
  Your key goes nowhere else.
  You can use dagboard.ai without AI too.
- **It works offline** once it has loaded, and it updates itself when a new version is out.

## Browsers

dagboard.ai runs fully in Chromium-based browsers, such as Google Chrome and Microsoft Edge.
Safari and Firefox run the core of the app.
R bricks are checked in Chromium-based browsers first.

## Learn more

- [dagboard.ai](https://dagboard.ai): the app, the samples and the docs.
- [The docs](https://dagboard.ai/docs/): getting started, dagboards, Logic and Link Bricks, R bricks, converting code and spreadsheets, widget packages, bundles, sources and sharing, setting up AI and using dagboard.ai with Claude, where your work is kept, browsers, and frequently asked questions.

## For developers

This folder holds the single-user edition:

| Folder | What |
|---|---|
| `client/app` | The React app |
| `client/backend-worker`, `monoserver` | The app's backend, which runs in a Web Worker and keeps your data in IndexedDB |
| `workers/pyodide-host` | The Pyodide workers that run Python bricks |
| `workers/webr-host` | The webR workers that run R bricks |
| `samples` | The sample dagboards and their saved results |
| `site` | The dagboard.ai website and its docs |
| `mcp` | dagboard.ai for AI clients, through MCP |
| `dev` | `npm run su`, which runs all of it locally |

It builds on the shared packages in [`../common`](../common): the UI, the widgets, the contracts and the Python and R bridges that run bricks.

To run it locally, from the repository root, with Node 22.13 or later:

```bash
npm ci
npm run su        # the app on http://localhost:5173/
```

[`dev/README.md`](dev/README.md) lists every mode, such as the release build, the site and the tests, and what each needs, such as CPython 3.14 to build the Python assets.
