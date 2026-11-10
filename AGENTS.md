# Working in dagboard

Instructions for AI agents (Claude Code and others).
Humans: start with [README.md](README.md).

## The repo

- dagboard.ai is the single-user edition of microQuant: it runs bricks, plain Python and R functions, as DAGs, and shows their results in dagboards, entirely in the browser.
- It's a React app, a TypeScript monoserver in a Web Worker in place of a server, and Pyodide and webR workers that run the bricks.
- The contracts are protobuf, shared with microQuant's multi-user edition, so dagboards and data move between the editions unchanged.

| Path | What | Area |
|---|---|---|
| `common/client` | The packages the app's UI builds on: the API client, the app shell, the model, the UI and its kit, the widget SDK and the widgets | `co` |
| `common/contracts` | The protos, the code generated from them, the dagboard format and the assistant's operations | `co` |
| `common/conformance` | Conformance tests for the DAG engines | `co` |
| `common/workers/py` | bridge-core, the Python bridge that imports, describes and runs bricks | `co` |
| `common/workers/pyodide` | Pyodide in Node with bridge-core loaded, and the runner of the libraries' tests under it | `co` |
| `common/workers/r` | The R bridge, which runs R bricks in webR | `co` |
| `common/workspace` | The workspace's shared TypeScript, ESLint and Vitest config, and the boundary and manifest checks | `co` |
| `singleuser/client` | The React app, in `app/`, its backend worker, in `backend-worker/`, and the release manifest and Service Worker, in `release/` | `su` |
| `singleuser/monoserver` | The server that runs in a Web Worker and keeps the user's data in IndexedDB | `su` |
| `singleuser/workers` | The Pyodide and webR hosts, which run Python and R bricks | `su` |
| `singleuser/samples` | The sample dagboards' snapshots, which the app's build packs as bundles | `su` |
| `singleuser/site` | The dagboard.ai site and its docs | `su` |
| `singleuser/mcp` | dagboard.ai for local AI apps, through MCP | `su` |
| `singleuser/dev` | `npm run su`, which runs all of it locally | `su` |
| `userlibs/` | A copy of the default library: the bricks, the sample dagboards and their release, which the app's build reads | `ul` |
| `userlibs/checks` | The library's checks: every sample fits its bricks and computes, and the R libraries' tests pass in webR | `ul` |

## `userlibs/` is a copy

- The default library's own repos are `micro-quant/brickutils`, the standard bricks, and `micro-quant/samples`, the example bricks and the sample dagboards.
- `userlibs/` holds a copy of them until the app loads them from those repos as its default sources.
  Then it goes.
- Don't change it here: a change to a brick or a sample goes to the library's source of truth.

## The source of truth

- Until its cut-over, this repo is refreshed from microQuant's monorepo, which stays the source of truth for `common/`, `singleuser/`, `userlibs/` and the files the refresh writes at the root, this one among them.
  A change made here to any of them would be overwritten, so it's made there.
- After the cut-over, this repo is the source of truth, and the rules below are the whole of how agents work here.

## Hard rules

1. **Branches.**
   Never commit to or push `main` or `aimain`.
   Work on a branch named `ai-<area>-<type><issue>-<slug>`, created from `origin/aimain`, and open a pull request into `aimain`.
   - area is `co`, `su` or `ul`, from the table above; type is `f` (feature), `b` (bug) or `t` (task or tooling), followed by the issue's number when there is one.
   - Example: `ai-su-f142-pyodide-pool`.
     Regex: `^ai-(co|su|ul)-(f|b|t)[0-9]*(-[a-z0-9]+)+$`
   - This overrides any default branch name your tool or session suggests.
2. **Git safety.**
   - Push only to `origin`, and never force-push.
   - Once your pull request is merged, delete its branch.
   - A person merges pull requests here until a merge manager runs.
3. **Agent files.**
   Don't edit `AGENTS.md`, `CLAUDE.md` or `.github/`: a person changes them.
4. **No documents in the repo.**
   Proposals, plans, designs and notes go in issues.
   The only markdown file you may add is a `README.md`.
5. **Secrets.**
   Never copy a secret value anywhere: code, tests, logs, issues or pull requests.
   If you find one, report where it is, not what it is.
   The repo's GitHub Actions secrets are kept in a secret manager, as one dotenv file per repository, and people set them in GitHub from there.
   Agents never read, print or copy those files or their values.

## What the code may hold

- **Only what the single-user edition needs.**
  Leave out entirely, rather than ship disabled: multi-org and multi-user logic, authentication and authorization beyond subscribers' sign-in, enhanced caching and streaming, the egress proxy, secret management, and cloud and cluster access.
  Shipped code can be reverse-engineered.
- **Client-side code and the contracts the client reads.**
  The server side of subscribers' accounts isn't in this repo, and nothing here imports it.
  `npm run lint` ends with the boundary and manifest checks that keep it out.
- **Dependencies:** `singleuser/` imports from `common/`, `userlibs/` and npm or PyPI packages, and `common/` imports nothing from `singleuser/`.
- **The user's secrets** are their AI key and their git hosts' tokens.
  Each stays in the browser's storage, reaches a worker only in memory, and never goes in a bundle, a folder, a cloud copy or Pyodide.
- **No new network access** at runtime: the app reaches only its own assets, the hosts its Content Security Policy names, and the hosts that the user's bricks and sources name.
  A change that adds a host says so in its pull request.
- **Slow tests:** a test that takes more than 5 s with its setup goes in a Vitest file named `*.slow.test.ts` or `.tsx`, or gets pytest's `@pytest.mark.slow`, and `npm test` leaves it out.
- **The contracts stay compatible.**
  `Any` type URLs are persisted, so keep the protos' package and message names unchanged.

## Comments and docs

This repo is open source, so its comments, READMEs and tests' names read on their own, for someone who has never seen its issues:
- say what the code does and why, and put the design's reason in the comment itself;
- cite no issue or pull request, plan step code, date, decision or person;
- don't list the changes that touched the code, or open a module with a changelog: the pull requests and git history keep that.

READMEs say what a folder holds, how to use it and its rules.
Start each sentence and list item on its own line, so two pull requests that edit a README rarely change the same line.

## Verifying changes

With Node 22.13 or later, from the repo root, as the CI does (`.github/workflows/ci.yml`):

```bash
npm ci
npm run typecheck
npm run lint
npm test
```

- **Python bridge** (`common/workers/py`), with pip 25.1 or later:
  ```bash
  python3 -m venv .venv && . .venv/bin/activate && pip install --group dev
  python -m pytest -m "not slow"
  ```
- **Python under Pyodide,** from the root: `npm run test:pyodide`.
  It downloads Pyodide's packages once, about 340 MB, and builds the Pyodide host's assets, which need CPython 3.14.
- **R bridge and webR host,** in webR under Node, which they download from npm's registry once:
  ```bash
  npm run test:slow --workspace @microquant/r-bridge
  npm run test:slow --workspace @microquant/webr-host
  ```
- **The library's checks** (`userlibs/checks`): the samples' API and compute in `npm run test:pyodide`, and the R libraries' tests in webR:
  ```bash
  npm run test:slow --workspace @microquant/library-checks
  ```
- **The app's browser tests:** `npm run su -- test --e2e --browser chromium`, after `npx playwright install chromium` ([`singleuser/dev/README.md`](singleuser/dev/README.md)).
- **A Python library in `userlibs/`,** inside its folder:
  ```bash
  python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt pytest
  python -m pytest -m "not slow"
  ```
- Report what you ran, and what you couldn't run.
