# Run the single-user edition locally

`npm run su -- [mode]` runs the single-user edition on this machine in each of its modes, with the steps that mode needs first, as the `@microquant/dev` workspace package. It runs the packages' own npm scripts, which their READMEs describe: [the app](../client/app/README.md), [the site](../site/README.md), [the Pyodide host](../workers/pyodide-host/README.md) and [bridge-core in Pyodide](../../common/workers/pyodide/README.md).

From the repo root, with Node 22.13 or later:

```bash
npm run su                       # the app in Vite's dev server, on http://localhost:5173/
npm run su -- preview            # the app's static build, served with the host's headers, on http://localhost:4173/
npm run su -- release            # the release build, with its Service Worker, on http://localhost:4173/
npm run su -- site               # the dagboard.ai site's pages on http://localhost:5174/docs/, naming the app on 5173
npm run su -- assets             # the Pyodide host's assets, built again
npm run su -- test               # typecheck, lint and test the workspace
npm run su -- test --pyodide --e2e --browser chromium
npm run su -- release --dry-run  # print the steps instead
```

## Modes

| Mode | Runs | For |
|---|---|---|
| `dev` (the default) | `vite` for `@microquant/app`, which serves the Pyodide host's assets from its `dist/` | working on the app, with hot reload |
| `preview` | `vite build`, then `vite preview`, with the headers the app's host sends: cross-origin isolation and the CSP | what the static files do, without a Service Worker |
| `release` | `build:release` with the built assets, at Brotli quality 1 since the preview serves the plain files, then `vite preview` of `dist/`. The sizes it prints are then over the budgets, which hold at quality 11 | the Service Worker: installing, working offline, switching to the next release on reload |
| `site` | the app's dev server on 5173 and the site's on 5174, with `SITE_APP_URL` set to the app, side by side | the site's docs, legal pages and gallery, which the app's release holds, whose links into the app are on their own origin |
| `assets` | `fetch` in `@microquant/bridge-core-pyodide`, then `build:assets` in `@microquant/pyodide-host` | after changing a user library, bridge-core or the host's Python |
| `test` | `npm run typecheck`, `lint` and `test` at the root; `--pyodide` adds `npm run test:pyodide`, and `--e2e` the app's `e2e` | checking a change before a pull request |

A server runs until Ctrl-C, which stops every server the mode started. A step that fails stops the rest, and `npm run su` exits with its code.

The app's builds and its dev server read their settings from the environment, as [the app's README](../client/app/README.md#samples) says.
A new workspace starts with the default sources, brickutils and the samples, which the browser reads from their git repos; while a repo is private, it asks for a token for its host, and the app runs without its bricks until it has one.
`APP_DEFAULT_SOURCES=off npm run su -- [mode]` gives the app its built-in libraries instead, from the Pyodide host's assets, and the browser tests of `test --e2e` run on a release built the same way.

## What runs first

- **Node:** `npm run su` checks first that it's 22.13 or later, and stops with what to do when it isn't (`src/node-check.mjs`, in plain JavaScript, since an older Node stops at `--experimental-strip-types` before it reads `main.ts`).
- **The workspace:** `npm ci`, when `node_modules` has no install, or with `--install`. When the install isn't the one `package-lock.json` records, as npm's own record of it, `node_modules/.package-lock.json`, says, such as after a pull that changed the lockfile or added a workspace package, or an `npm install` of another version, it stops with "Dependencies changed since your last install: run `npm ci`" and what differs, and clears the app's Vite cache, whose pre-bundles would outlive the install.
- **The Pyodide host's assets:** when they aren't built, or with `--rebuild-assets`, before a server or the browser tests. Without them the app runs, and no brick does. They need CPython 3.14, whose bytecode Pyodide 314 runs, and download Pyodide's packages from its GitHub release and the libraries' requirements from PyPI. The runner checks the Python's version first, and refuses with what to do.
- **Stale assets:** built again, with "The libraries changed", when a library in `userlibs/`, bridge-core, the package lists or the host's Python or build changed since they were built.
  Their build records a hash of those files in the host's `.build/built.json` (`build/inputs.ts`), and `npm run su` compares it with the files now.
  Assets built before the build recorded one count as changed, once.
- **Not rebuilt on its own:** the release after a change to the app: run the mode again.

## Options

- `--no-python` skips the assets. `release` refuses it, since a release holds them.
- `--rebuild-assets` builds them even when they're there and current, and `--python <exe>` names the CPython 3.14 that builds them: by default `python3.14` where it's on PATH, else `python3`.
- `--install` runs `npm ci` first.
- `--port <port>` sets the server's port, the site's in the `site` mode, and fails rather than moving when it's taken. The app stays on 5173 in the `site` mode, which the site's docs name.
- `--host <address>` is where the servers listen, such as `0.0.0.0` for another device, a VM or a container's forwarded port. Only `localhost` is a secure context over plain HTTP, so on another address the page isn't cross-origin isolated, and has no Service Worker or folder access.
- `--pyodide`, `--e2e` and `--browser <chromium|firefox|webkit>` are for `test`. The browser tests need Playwright's browsers: `npx playwright install <browser>`.
- `--dry-run` prints the steps as shell lines from the repo root, with `&` before the servers that run side by side.

## Which mode for which harness

| Harness | Command | Why |
|---|---|---|
| A terminal on your machine | `npm run su`, or `npm run su -- site` for the site's pages | hot reload, in your browser on `localhost` |
| Checking offline behaviour or an upgrade | `npm run su -- release` | the only mode with the Service Worker |
| A coding agent, on your machine or in a cloud container | `npm run su -- test`, with `--e2e --browser chromium` for the flows | it can't use your browser: the checks and Playwright's browsers report what a page does. A cloud container has Chromium only |
| A VM, a dev container or another device | any server mode with `--host 0.0.0.0` | reachable from outside, without cross-origin isolation unless it's reached as `localhost`, such as through a forwarded port |
| Without CPython 3.14 | `--no-python`, or `--python <exe>` | the app runs; bricks need the assets |

## Files

| File | What |
|---|---|
| `src/plan.ts` | Each mode's steps, from the options and what the machine has |
| `src/main.ts` | The command line: reads the options and the machine, then runs or prints the steps |
| `src/install.ts` | How the install differs from `package-lock.json` |
| `src/node-check.mjs` | The Node's version, checked before `main.ts` runs |
| `deploy/cloud-run.sh` | The test deployment's deploy, on Cloud Run behind IAP, which `deploy-test.yml` runs, with every setting from the environment and a `--dry-run` ([the app's README](../client/app/README.md#deploying-it)) |
| `test/plan.test.ts` | Each mode's steps, and the refusal of a changed install |
| `test/install.test.ts` | The differences from `package-lock.json`: a package at another version, missing, not linked or not recorded, and none for another platform's optional packages |
| `test/node-check.test.ts` | The Node's version: the engines' oldest, and what an older one says |
| `test/cloud-run.test.ts` | `deploy/cloud-run.sh`'s dry run, with fake settings |

`npm test --workspace @microquant/dev` runs the tests.
