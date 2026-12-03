# Shared code

The code that the dagboard.ai app in `singleuser/` builds on, and that microQuant's multi-user edition shares: the UI's packages, the contracts, the conformance runner, the bridges that run bricks, and the workspace's config and checks.

| Folder | What |
|---|---|
| [`client`](client/README.md) | The packages the app's UI builds on: the model, the UI kit, the widgets, the backend ports, the widget SDK, ui-core and the app shell |
| [`contracts`](contracts/README.md) | `@microquant/contracts`: the shared protos and the code generated from them, the dagboard file format, and the AI operations, instructions and widget catalogue |
| [`conformance`](conformance/README.md) | `@microquant/conformance`: the runner that replays the shared fixtures and vectors against a DAG engine, and compares each answer with the recorded one |
| [`workers`](workers/README.md) | The bridges that run bricks: bridge-core in Python, bridge-core in Pyodide under Node, and the R bridge for webR |
| [`workspace`](workspace/README.md) | `@microquant/workspace`: the npm workspace's shared TypeScript, ESLint and Vitest config, and its boundary and manifest checks |

## Rules

- `common/` imports nothing from `singleuser/`: the single-user edition builds on `common/`, never the other way round.
  `npm run lint` ends with the boundary checks that keep it so ([`workspace`](workspace/README.md)).
- microQuant's multi-user edition builds on a copy of `common/`, so its exports stay compatible.
  A change adds a new name, package subpath or proto field beside the old one, rather than renaming or removing one, or changing what it means.
