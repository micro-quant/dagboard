# ui-core

The app that studio and the single-user client share, as the `@microquant/ui-core` workspace package: the providers, the shell, the overlays and the assistant, dagboards with their widgets, and the function pages with the graph and brick editors. Each edition mounts its pages from its own routes. Studio imports it as [common/client's README](../README.md) describes.

| Folder in `src/` | What |
|---|---|
| `core/backend/`, `core/tenant/` | `BackendProvider`, which gives the code the backend ports of `@microquant/api-core`, with a fake backend for tests, and `TenantProvider`, which gives it the edition's `Scope`: the org, the buckets and the links |
| `core/layouts/` | The shell, with a navbar slot that a page fills through `useLayoutStore`'s `Navbar`, at its `navbarWidth`. A page that turns the store's `header` off shows its navbar in the header's place, as the single-user app's pages do, and the navbar is then the one menu |
| `core/appearance/`, `core/user-settings/`, `core/providers/` | The appearance and the user settings, and the theme. `AppearanceProvider` also fills the widgets' chart theme from the appearance's dashboard theme. The Settings dialog lists the edition's sections, from the shell's `settingsSections`, before its own |
| `core/bundles/` | For a backend with `bundles` (the single-user edition's): exporting the workspace as a zip, restoring a backup after a preview of what it would do, and the warning on the first save that the dagboards are kept only in this browser. A dagboard isn't shared or opened as a zip. With `sources` too, the sources a dagboard comes from, a repo or a folder, opened untrusted in a sandbox of their own until the user trusts them |
| `core/code-import/` | For a backend with `bundles` and `codeImport` (the single-user edition's): the modal that converts a notebook or a Python module into a dagboard, within `CODE_IMPORT_LIMITS`, and its review before the import. With `convertRepo`, it takes a public GitHub repo's URL in place of the code, and the review names the repo and the commit |
| `core/workspace-storage/` | For a backend with `storage` (the single-user edition's): the Settings dialog's rows, in Your data, on where the workspace is kept and whether the browser keeps it, the status the first save's warning reads, and, where the port can, keeping the workspace in a folder too, on the device or in a cloud drive |
| `core/ai-assistant/`, `core/overlays/` | The assistant, the spotlight, the About dialog and the other overlays. The assistant's panel draws the conversation, knows the page it's beside (`store/useAssistantPageStore.ts`), and says at its foot, in both editions, that it's an AI whose answers may be wrong (`AI_DISCLOSURE`) |
| `core/tips/` | The first-use tips: sets of short popovers, in `tip-sets.ts`, that each show once on their trigger and point at a control's `data-tour`. An edition adds its own through the shell's `tips`, and the user settings' `seenTips` and `tipsOff` remember what the user has seen. The first-app tutorial, `first-app.ts`, walks a new user through building a first app on their first new, empty dagboard, a tooltip a step, each step done once the dagboard has it; the dagboard's page shows it, `dashboards/components/FirstAppTutorial.tsx`, and an edition's `tips` can put hints of its own before a step's |
| `core/common/`, `core/custom/`, `core/hooks/`, `core/utils/`, `core/types/` | The pieces that read app state, and their helpers |
| `dashboards/` | `DashboardPage`, the dagboards list, editing in place with no edit bar, the grid, the DAG graph and a box's or a wire's run details, the input and output panels, the dagboard's settings, and a new dagboard's empty state |
| `dashboards/toolbar/` | The dagboard's toolbar, at the top of its page when the shell's `dagboardToolbar` asks for it, as the single-user app's does and studio's doesn't: the breadcrumb, the run status and the unsaved changes, then Edit and Graph, each with its label beside its icon, or its icon only on a phone, and, as icons (`ToolbarButton.tsx`), Share, whose dialog has the Link and PDF tabs, Full screen and ⋯, with the edition's items for the open dagboard (`useDagboardItems`). `view-switch.ts` makes a press of Edit or Graph show at once. `DagboardToolbar.tsx` puts together the parts in `bar/`: the breadcrumb, the buttons and ⋯, the edit strip of a page without the toolbar, and their state |
| `functions/` | `FunctionsPage`, the brick editor with its inputs and outputs, and the input fixtures. A new brick's page takes the draft an edition leaves in `brick-draft.ts` (`setBrickDraft`), as the single-user app's Make does: its code goes into the editor, and its prompt goes to the assistant's Suggest Code, whose code is written into the editor. `link-brick.ts` has a Link Brick's template, a client of an API with a timeout and errors that say what went wrong |
| `emotion.ts` | The `sx` and `styles` props of `@mantine/emotion`, which ui-kit declares |

## Imports

Every file is an entry point. Studio imports it by its path under `src/`, with no extension, as `@microquant/ui-core/dashboards/DashboardPage`. Inside the package, imports are relative and name their extension.

## What the edition provides

- **The providers** around its routes: `QueryClientProvider`, `BackendProvider`, `TenantProvider`, `ShellSlotsProvider`, `AppearanceProvider` and `ThemeProvider`. `renderPage` in `src/dashboards/DashboardPage.testing.tsx` mounts them as an edition does.
- **The routes,** on TanStack Router. The pages take what the route reads from its URL as props: `DashboardPage` the dagboard's org, bucket and id, and `FunctionsPage` the function's id. `DashboardPage`'s `viewOnly` only shows the dagboard, with no right-click menu and so no way to edit it, as studio's view in an AI client does. The code reads the search params that the pages share, such as `layout` and `subdag`, with `useSearch({ strict: false })`, and navigates with `useNavigate`, `Link` and the scope's links.
- **The public files** that the code names by URL: `/favicon-light.ico`, `/favicon-dark.ico` and `/error-icon.png`. Studio also serves its fonts, from its own `fonts.css`.
- **A Vite build:** each default widget's component loads from its own chunk, with a dynamic import in `@microquant/widgets`, and `core/providers/ThemeProvider.tsx` imports the libraries' CSS.
- **Its widgets, optionally:** the dagboards and the function pages take their widgets from `useWidgetRegistry()`, which gives the default widgets unless a `WidgetRegistryProvider` around them gives another registry, such as one with outside widget packages' `framedWidget`s. `InstalledWidgetsProvider`, around the router, gives the packages installed through the backend's `widgets`, and draws its children once they're listed. Its registry is live (`createLiveWidgetRegistry`): installing or removing a package changes its widgets but not the registry, whose version the parts that list or draw widgets follow, so a dagboard open in edit mode keeps its store.
- **The outside widgets' frame,** for an edition that runs them: the `widgetFrame` slot, the URL where it serves `@microquant/widget-sdk`'s `FRAME_DOCUMENT` as `FRAME_FILE`, with `FRAME_POLICY` and its isolation headers. Without it, an outside widget says it can't run in this app. The single-user app serves it (`vite/widget-frame.ts`); studio doesn't yet.

## Rules

- **Workspace packages:** it imports `@microquant/model`, `@microquant/ui-kit`, `@microquant/widgets`, `@microquant/widget-sdk`, `@microquant/api-core` and `@microquant/contracts`, and only the editions import it, studio and the single-user app (`singleuser/client/app`), and `@microquant/app-shell`, the shell they share, with no other shared package building on it (`ui-core-layers` and `ui-core-on-top` in `npm run check:boundaries`).
- **UI libraries** are `peerDependencies`, which the edition installs: ui-kit's, and TanStack Router and Query, gridstack, Tiptap's editor, the other Mantine packages, `mantine-contextmenu`, immer and dexie. The widgets' own, such as AG Grid, Plotly and Tiptap's extensions, are `@microquant/widgets`' peers, which the edition installs too. The workspace installs them as dev dependencies at studio's versions, with the packages they need of each other, such as every `@tiptap/*` package, and `npm run check:studio-versions` keeps them there. Pure helpers, such as `zod` and `marked`, are dependencies.
- **Lint:** the workspace's ESLint, with studio's conventions: an unused name starts with `_`, a caught error may go unused, `any` is a warning, and `a && f()` and a default overwritten before it's read are allowed. Studio's checks against reading the tenant from string literals or checking for microQuant's own users stay. A type-only import is written `import type`: with `verbatimModuleSyntax`, `import { type A }` still loads its module, and Vite bundles it. There's no React hooks rule in the workspace yet.

## Tests

The tests sit beside the code, as `*.test.ts` and `*.test.tsx`, and run in Vitest on jsdom.
Most render a page or a component over `fakeBackend` (`core/backend/fake-backend.ts`), with only the ports it needs; `src/dashboards/DashboardPage.testing.tsx` does so for the dagboard page's tests, `DashboardPage*.test.tsx`.
A test file that shares setup with others imports it from a module beside them that isn't a test file, first when it mocks a module.
What each test checks is in the test, not here.
Every test fails if the text it puts in the page names `_private` or `_root` (`src/test-setup.ts`): ids show by `@microquant/contracts/names`' display names.

## Run

From the repo root: `npm test --workspace @microquant/ui-core`, or the whole workspace with `npm ci && npm run typecheck && npm run lint && npm test`.
