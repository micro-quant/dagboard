# app-shell

The app shell that the single-user app and studio share, as the `@microquant/app-shell` workspace package.
It builds on `@microquant/ui-core`, as each edition does, and holds what both editions show around ui-core's pages.
The single-user app mounts it, and so does studio.

| Path in `src/` | What |
|---|---|
| `sidebar/recent.ts` | The record of the dagboards and bricks opened last, for each org the lists show, in localStorage's `microquant.recent:<org>`, read from the earlier `microquant.recent` while an org has none of its own; `forgetRecent()` forgets every org's, for an app that signs users out |
| `sidebar/useRecentItems.ts`, `sidebar/groups.ts` | The sidebar's favorites and recent ones, and its groups of them |
| `sidebar/listed-places.ts` | Where the sidebar's lists look, so that a star is dropped only for a dagboard or brick gone from there |
| `sidebar/rail.ts` | The sidebar's widths, and the rail that a route asks for with `staticData.rail` |
| `sidebar/shown-items.ts` | Which of the edition's sidebar items show now |
| `sidebar/Sidebar.tsx`, `sidebar/panel/`, `sidebar/SidebarLayout.tsx` | The sidebar, the one menu, its rail, and the layout route that puts it beside every page, with Make's dialog; `sidebar/panel/` holds the sidebar's styles, its rows, groups and foot, the rail's icons and menus, and their hooks |
| `sidebar/LearnMore.tsx` | Learn more's menu |
| `Prompt.tsx`, `home/Suggestions.tsx` | The prompt, whose Go asks the assistant to build a dagboard, or converts the files or the repo it was given, and the suggestions it types out while it's empty |
| `link-ai.tsx`, `link-ai/` | The assistant's AI: AI credits or an own key, and the model, as a dialog and as Settings → AI's first part, and whether an AI is set up, over the backend's `assistantKey` and the assistant's credits; `link-ai/` holds its hooks, the form's state and its views |
| `home/settings.ts`, `home/HomeSettings.tsx` | Settings → Home's settings, in localStorage's `microquant.home`, and Settings → Home's section |
| `make/make.ts`, `make/MakeDialog.tsx` | Make: its choices, its dialog, and the store that opens it |
| `home/Welcome.tsx`, `home/suggestions.ts` | The welcome: the edition's headline, the large prompt with the suggestions it types out, where to start from, the edition's samples and "New here?", with the edition's banner, button, lines and last section where its `home` slot gives them |
| `home/SamplesRow.tsx`, `home/Dagboards.tsx` | The home once the workspace has a dagboard: the row of the edition's samples, and the dagboards, as cards or a list |
| `home/cards.tsx` | The picture cards of the home |
| `preview.ts`, `home/previews.ts` | A dagboard's picture, drawn from the values its first chart was given, and `withPreviews`, the backend's wrapper that keeps it on a save after a compute |
| `Key.tsx` | A tagline's key word, set apart in the theme's `--app-key` |
| `AppShellProviders.tsx` | The shell's providers, around the router: ui-core's, with what the edition gives, the app's look's theme, and the charts' credits on the Licences page |
| `routes/shell-routes.ts` | `shellRoutes`, the routes of Learn more's pages, which the edition mounts under its layout route |
| `routes/` | The pages around ui-core's: the home (`HomeRoute`), a dagboard's, a brick's and the dagboards' list, which record what was opened, and Learn more's pages: their frame (`AppPage`), About, Keyboard shortcuts, Licences, the docs and the legal documents |
| `docs/DocsResults.tsx`, `docs/DocsSearch.tsx` | The docs' pages and headings that match in Search, as the `SpotlightResults` slot |
| `page-links.ts` | The links to the docs' pages and the legal documents: the shell's routes, or the host's pages that the `sitePages` slot names |
| `licences.ts` | The parser of the `licenses.txt` that the `licenses` shell slot names |
| `leaving.ts` | `leavable`, for a route's lazy chunk that fails while the page is being left |
| `Upcoming.tsx` | The badge on what comes later |
| `theme.ts`, `theme.css`, `fonts.css` | The app's look: Mantine's defaults under the edition's appearance (`APP_THEME`), the colours that differ between the schemes as `--app-*` variables, and the files of Geist and Geist Mono |
| `emotion.ts`, `shared-packages.d.ts` | The types of ui-core's files that the package's own tsconfig doesn't see: the `sx` and `styles` props of `@mantine/emotion`, and html2pdf's source |

## Imports

Every file is an entry point, by its path under `src/` with its extension, as `@microquant/app-shell/sidebar/recent.ts`.
Inside the package, imports are relative and name their extension.

## What the edition provides

- **Its providers,** through `AppShellProviders`: its backend, its tenant, such as ui-core's `TenantProvider` with its `Scope`, its slots and its appearance.
  Where it has its own, it gives its query client's provider, such as one that keeps queries in the browser, and its widget registry.
  The router's provider is inside them, and what the edition shows beside the routes, such as the AI client's call panel, is their children.
- **The routes** that mount the pages, on TanStack Router: the dagboard's route's loader gives `org`, `bucket` and `dashboardId`, and the brick's `functionId`.
  Learn more's pages, `/about`, `/shortcuts`, `/licences`, `/docs`, `/docs/$page` and `/legal/$document`, are `shellRoutes`, which the edition mounts under its layout route of `SidebarLayout`, with its legal documents.
  An edition whose host serves its docs and legal documents as pages of their own, as the single-user app's, mounts neither (`shellRoutes({ docs: false })`), and names their paths in the `sitePages` slot, so the shell's links load them.
  The home's router context has `opening.home`, whether the app opened at the home, which `HomeRoute` reads once and sets false.
- **Its name,** as its default appearance's `branding.name` (`useEditionName()`), which Settings → Home, Learn more, About and the legal pages say.
- **Its mark,** the `loaderMark` slot, whose symbol the rail starts with; without one, the rail has the home's icon.
- **Its part of Learn more,** through the `learnMore` slot: its own pages, its links out, microQuant's legal documents for it, and what About says of where it runs.
- **Its docs,** through the `docs` slot: their pages, and a loader of each, unless they're the host's pages, and of their headings; without them, Learn more has no Docs.
- **Its part of the home,** through the `home` slot: the welcome's headline and the line under it (`hero`), and its samples (`samples`): the gallery's page, a route or the host's page (`PageLink`), how many there are, the welcome's row and the home's chips, drawn with `useSampleChipStyles`, and the rows of the samples of the sources the user added, under them (`Sources`); without them, the welcome has the shell's headline, and the home no samples.
- **What it counts,** through the `track` slot: the events of `ShellEvents`, the prompt's Go and an AI linked, in its analytics. Without it, nothing is counted.
- **Its sections of the Settings dialog** (`settingsSections`), among them `HOME_SETTINGS`, and the first part of an AI section, `AiSourceSettings`, and its `assistantSetup`, `link-ai.tsx`'s, when its assistant needs AI credits or the user's own key.
  A backend with no `assistantKey` port, as studio's, whose org's AI engine answers, has its AI linked by the edition, so the prompt and Make ask the assistant at once.
- **The look:** it imports `theme.css`, whose `--app-*` colours the pages name, such as `--app-tint`, `--app-control-border` and `--app-key`, and `fonts.css`, for which it installs `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`, and `AppShellProviders` gives `APP_THEME` to ui-core's `ThemeProvider`.
  Its appearance says which fonts it uses.

## Rules

- **Workspace packages:** it imports `@microquant/ui-core` and the packages ui-core builds on, and only the editions import it (`app-shell-layers` and `app-shell-on-top` in `npm run check:boundaries`).
- **No edition's own code:** what only one edition has, such as the samples, the monoserver, the Pyodide host, analytics or its brand, comes through ui-core's shell slots, or a new slot.
- **UI libraries** are `peerDependencies`, which the edition installs, at studio's versions, as ui-core's are; the workspace installs them as dev dependencies, and `npm run check:studio-versions` keeps them there.
- **Lint:** the workspace's ESLint, with ui-core's checks against reading the tenant from string literals or checking for microQuant's own users.

## Tests

The tests sit beside the code, as `*.test.ts` and `*.test.tsx`, and run in Vitest.
The pages are tested where the editions mount them: in the single-user app's own tests and browser tests, and in studio's end-to-end tests, on the multi-user side.
The legal page, which only studio mounts, is tested here (`routes/LegalRoute.test.tsx`).

## Run

From the repo root: `npm test --workspace @microquant/app-shell`, or the whole workspace with `npm ci && npm run typecheck && npm run lint && npm test`.
