# Client packages

The UI code that studio and the single-user client share, as workspace packages.

| Package | What |
|---|---|
| [`model`](model/README.md) | `@microquant/model`: the dagboard model, with no UI: its types, its converters to and from the gateway's JSON, and the widget registry the converters are given |
| [`ui-kit`](ui-kit/README.md) | `@microquant/ui-kit`: the components that read no app state, on React and Mantine: inputs, buttons, loaders, modals and panels |
| [`widgets`](widgets/README.md) | `@microquant/widgets`: the default input and visualization widgets, one folder per widget with its config and its component |
| [`api-core`](api-core/README.md) | `@microquant/api-core`: the backend ports, their shapes and errors, `cleanDagboard`, and the ports' contract tests |
| [`widget-sdk`](widget-sdk/README.md) | `@microquant/widget-sdk`: outside widgets' sandboxed frame and the SDK their packages bundle: the messages, the frame's document and CSP, the host that frames a package, `connect()` with the theme's tokens and the wire format's values, a local harness and an example package |
| [`ui-core`](ui-core/README.md) | `@microquant/ui-core`: the app on top of them: the providers and the shell, dagboards with the widgets' registry, and the function pages. Each edition mounts its pages from its own routes |
| [`app-shell`](app-shell/README.md) | `@microquant/app-shell`: the app shell on top of ui-core that both editions show: the sidebar's favorites and recent ones, Home's settings, Make, and the pages around ui-core's. The single-user app mounts it, and so does studio |

## How studio imports them

Studio isn't in the npm workspace: it installs from its own `package.json`, because it syncs to its own repository. It reads the packages from source, with its own TypeScript and Vite:
- **In microQuant's multi-user repository** from `../../common/client` and `../../common/contracts`.
- **In studio's single repo** from `studio-common/`, a submodule: the `studio-common` repository, which holds `common/client` at `client/` and `common/contracts` at `contracts/`, so its paths match `common/`'s. faasd-worker mounts `bridge-core/` the same way.

Two places resolve the imports, and they try `studio-common/` first, then `../../common/`:
- `paths` in studio's `tsconfig.json`, for tsc and the editor;
- studio's `config/vite/shared-packages.ts`, for Vite and Vitest. Vite reads `studio-common/` when `studio-common/client` exists, so an empty submodule folder, as a checkout of microQuant's multi-user repository has after a sync, falls back to `common/`.

The packages' own imports, such as `@bufbuild/protobuf`, `lodash-es` or React, resolve from studio's `node_modules`, so studio needs no symlink and no second install, and its bundle holds one copy of each:
- **Vite:** `shared-packages.ts` resolves every bare import in a package's file as if a file in studio's folder made it. It does this before Vite's own resolver, which would find the workspace's copies in microQuant's multi-user repository.
- **tsc:** studio's `paths` name each package the shared packages import, so tsc reads studio's copy, and can type-check them when the workspace isn't installed. A new import of a package needs a `paths` entry too.
- **Versions:** studio's manifest lists the packages, and `npm run check:studio-versions` fails when the workspace's lockfile installs another version than studio's.

## Code that studio imports

- **Exports:** a new entry point, such as `@microquant/api-core/contract`, needs a `paths` entry and a Vite alias in studio. `@microquant/model/*`, `@microquant/ui-kit/*`, `@microquant/ui-core/*`, `@microquant/app-shell/*`, `@microquant/widgets/*` and `@microquant/widget-sdk/*` have one of each for all their files, and `@microquant/widgets` one for its `src/index.ts`.
- **Dependencies:** a dependency of a package that studio imports joins studio's `package.json` too, at the same version. Keep them few: studio's single repo installs them. UI libraries, such as React and Mantine, are `peerDependencies`, which the edition provides, and dev dependencies at studio's versions, which the workspace tests on.
- **Studio's settings:** studio type-checks these files with its own tsconfig, which sets `noUncheckedIndexedAccess`. The packages set it too, so the workspace's checks catch what studio's would. Vite builds them with Oxc, with the workspace's settings (`ES2022`, `verbatimModuleSyntax`) and React's automatic JSX runtime, since their tsconfig extends `@microquant/workspace`'s, which studio doesn't install.
- **Studio's checks** skip `studio-common/`: its tsc, ESLint, Prettier and Vitest see the packages only through studio's imports. Their own tests run in the workspace.

The multi-user dev stack's studio image copies `common/client` and `common/contracts` to `studio-common/` in the image, as studio's single repo has them.

The paid tables, `@microquant/pro-contracts` in `pro/contracts`, reach studio the same way: from `../../pro/contracts` here, and from its `pro-contracts/` submodule, the private `pro-contracts` repository, in its single repo. `shared-packages.ts` and the `paths` try `pro-contracts/` first, and the dev stack's image copies `pro/contracts` there.
