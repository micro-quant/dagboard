# Workspace config and checks

The TypeScript packages in `common/` and `singleuser/` form one npm workspace. Its root is the repo root, because npm only links members inside the root's folder and the repo root is the only folder that holds both. The root `package.json` lists the members: this package, `common/client/*`, `common/conformance`, `common/contracts`, `common/workers/pyodide`, `common/workers/r`, `singleuser/*`, `singleuser/client/*` and `singleuser/workers/*`.
In microQuant's multi-user repository, which reads a copy of `common/`, the root also lists that repository's own packages, its test and CI tooling and its conformance command for the multi-user stack.

This package holds the workspace's shared config and its boundary checks. The root has only `package.json` and `package-lock.json`: ESLint and Vitest look for their config in parent folders, so a config at the root would take over studio's lint and the spikes' tests.

## Commands

From the repo root:

```bash
npm ci
npm run typecheck   # TypeScript 7 in every package, re-checking only what changed since its last run
npm run lint        # ESLint in every package, on the files that changed since its last run, then the boundary, version, manifest and generated-code checks
npm test            # Vitest in every package
```

`run-all.mjs` runs `typecheck` and ESLint in the packages several at a time, one per CPU, those that depend on the most other packages first, and prints each package's output once it finishes.
`typecheck.mjs` checks a package with TypeScript 7, the native compiler, which is several times faster than TypeScript 5.
It takes `tsc`'s arguments: `-p <tsconfig>` checks another tsconfig of the package, as the app's worker one.
TypeScript 7 is the root's `typescript7` dev dependency, and only `typecheck.mjs` runs it.
ESLint and the editors keep TypeScript 5.9, the root's `typescript`, until typescript-eslint supports TypeScript 7, so an editor may miss an error that `npm run typecheck` reports.
Both packages have a `tsc` command, so `npx tsc` may run either: use `npm run typecheck`.
`npm run test:fast` and `npm run test:slow`, the packages a change reaches and CI's test jobs are microQuant's multi-user repository's own tooling, outside this package.
`vitest-sequencer.mjs` splits a package's test files into Vitest's shards by their times in `test-times.json`, so that the shards take about as long as each other.
Each time is the median, over recent CI runs, of the file's time as Vitest's reporter prints it in the logs of CI's test jobs; refresh them when a package's shards drift apart.

## Adding a package

Give it `lint`, `test` and `typecheck` scripts (`eslint .`, `vitest run`, `node <path to this folder>/typecheck.mjs`), `@microquant/workspace` as a dev dependency, and three config files built on this package's:

| File | Contents |
|---|---|
| `tsconfig.json` | `"extends": "@microquant/workspace/tsconfig.base.json"`, plus its `lib`, `types` and `include` |
| `eslint.config.mjs` | `export { default } from '@microquant/workspace/eslint.config.mjs';` |
| `vitest.config.ts` | `export { default } from '@microquant/workspace/vitest.config.mjs';` |

## Checks

- **Boundaries** (`dependency-cruiser.mjs`, `npm run check:boundaries`): code in `common/` and `singleuser/` never imports a third-party enterprise package, and `common/` never imports `singleuser/`.
  `@microquant/model` imports no UI library or `.tsx` file, and of the workspace packages only the contracts.
  `@microquant/ui-kit` imports only the model and the contracts, `@microquant/widgets` only those and ui-kit, `@microquant/widget-sdk` only the contracts, and `@microquant/ui-core` only those, ui-kit, the widgets, the widget SDK and api-core; no package in `common/` but `@microquant/app-shell` imports ui-core, which only the editions and the app shell build on.
  `@microquant/app-shell` imports only ui-core and the packages ui-core imports, and only the editions import it.
  Nothing in `common/` or `singleuser/` imports Highcharts or `@microquant/widgets-highcharts`, multi-user's Highcharts widgets.
  Firebase's packages are enterprise packages, but the app's lazy sign-in module (`src/account/firebase.ts`) and its sign-in page (`src/account-sign-in/`) may import them, for subscribers' sign-in, which free use never loads.
  dependency-cruiser checks resolved paths, type-only and dynamic imports included.
  An import it can't resolve fails too, since it can't be checked.
  A package imports another workspace package, by name or by path, only when its `package.json` lists it, so that the tests a change needs follow those lists.
- **Manifests** (`check-manifests.mjs`, `npm run check:manifests`): the root `package.json` and those in `common/` and `singleuser/` never declare a third-party enterprise package, as a dependency, alias or override.
  None declares Highcharts, its React component or `@microquant/widgets-highcharts`.
  Only the app's (`singleuser/client/app/package.json`) declares Firebase's packages.
- **Single copies** (`single-copies.mjs`, `npm run check:single-copies`): the lockfile installs one copy each of React, Mantine, Emotion, Tiptap and TanStack Query and Router.
  These keep their state in a React context, or check that their objects come from their own copy, so a second copy breaks the app at runtime: a `MantineProvider` from one copy isn't seen by components from another.
  npm nests a second copy under a workspace when that workspace pins a version the root's copy doesn't satisfy, as when an update moves some workspaces' pins and the lockfile keeps the root's old copy.
  To fix it, give every workspace the same version, delete the package's entries from `package-lock.json` and run `npm install`, so npm hoists one copy to the root.
- **A repo's own rules:** a repo that keeps closed-source code next to `common/` and `singleuser/` adds its own boundary rules to `dependency-cruiser.mjs`'s, by importing it and extending its `forbidden` list, and runs its own manifest check beside this one.
  Its rules then stay its own, whatever these files become.
- **Exhaustive switches** (`eslint.switches.mjs`, `npm run check:switches`): in the packages the script names, a `switch` over a union has a `case` for each member, or a `default` that takes the rest on purpose, so a member added to a union, such as a new oneof case in the contracts, shows each switch that must handle it.
  The rule reads types, so it runs apart from the packages' lint and without ESLint's cache, which would miss a switch whose union changed in another file.
  It runs as one ESLint process, where the packages' TypeScript programs share the files they have in common, with a 4 GB heap.
  It leaves out ui-core, the app shell and the app, whose programs hold most of the workspace and would more than double its time in CI's workspace checks job; they pass it when it runs on them.
- **Languages**:
  - `npm run check:i18n` runs model's catalog check (`common/client/model/src/core/i18n/check-catalogs.ts`): every message the app's code passes to `t()` is valid ICU, and every catalog has each one, with the same placeholders.
  - The ESLint rule `i18n/no-literal-text` (`eslint-i18n.mjs`) fails on JSX text and user-facing props that aren't wrapped in `t()`, in the folders `EXTRACTED` lists. Each PR that extracts a folder's text adds it there.
- **Generated code** (`npm run check:widget-catalog`, `npm run check:proto-codegen`): the widget catalogue in `common/contracts/ai/` and the code from the shared protos in `common/contracts/shared/` are up to date. The second needs `python3` ([`common/contracts/README.md`](../contracts/README.md)).
- **What a public repo holds**, each reading the whole repo it runs in, the files git tracks, or every file but those in `node_modules` and hidden folders outside a git repo:
  - **comments** (`comments.mjs`, `npm run check:oss-comments` in the public repo): comments, docs and test names cite no issue or pull request, plan step code, dated decision, or change tied to a date or a demo. A term that belongs, such as a spreadsheet's cell `A1`, goes in `comments-allow.mjs`, with its reason;
  - **licences** (`licences.mjs`, `npm run check:licences` there): every npm package the lockfile installs for the workspaces and the root's dev dependencies, and every Python package a requirements file pins outside tests, is under an allowed licence. A new Python package needs an entry in its `PYTHON` list, and an npm package whose lockfile entry has no SPDX licence an entry in `NPM_EXCEPTIONS`;
  - **hygiene** (`hygiene.mjs`, `npm run check:hygiene` there, which CI runs): no link to a private repo of the owner, no private host, Stripe ID, path into the closed-source code or address at microQuant's domains, and none of the words in `ARTIFACT_SCAN_TERMS`, which CI sets for the names a list in the repo would publish. A match that belongs goes in `hygiene-allow.mjs`, with its reason;
  - **secrets**: gitleaks, which CI runs with `gitleaks.toml`, its default rules and the tests' placeholder keys.

`highcharts.mjs` names Highcharts' packages and the package of its widgets for both checks.
`packages.mjs` lists the workspace's packages, from the root's `package.json`, for the boundary check and the CI tooling.
`firebase-auth.mjs` names Firebase's packages, the manifest that may declare them and the files that may import them.
`enterprise.mjs` defines enterprise code: a short list of third-party packages for gRPC, cluster, cloud and sign-in, which the boundary and manifest checks refuse, and the multi-user stack's folder, whose modules and packages the app's build checks refuse too.
The tests in `test/` run each check on a sample violation of every kind, and on clean code.
`test-tree.mjs` writes the sample repos those tests run in, and runs a script there: other packages' Vitest tests of scripts that read a repo import it as `@microquant/workspace/test-tree.mjs`.
