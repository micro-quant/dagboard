# widgets

The default widgets that studio and the single-user app share, as the `@microquant/widgets` workspace package: every input and visualization widget a dagboard can use, each in its own folder with its config and its component. ui-core gives them to the dagboards through its widget registry. Studio imports the package as [common/client's README](../README.md) describes.

| In `src/` | What |
|---|---|
| `inputs/<widget>/`, `visualizations/<widget>/` | One folder per widget, named for its type in kebab case: `config.ts`, its config; `widget.tsx`, its component; its styles, if any; and `index.ts`, which exports the widget as a `WidgetModule` |
| `index.ts` | `defaultWidgets`, the list of every widget folder's module, and the `WidgetModule` and `WidgetComponentType` types |
| `WidgetModule.ts` | `WidgetModule`: a widget's config, and `load`, which imports its component from its own chunk when it's first drawn |
| `createWidgetConfig.ts` | `createWidgetConfig`, which types a config and keeps its slots' literal types for the component's props |
| `shared/` | What several widgets use: the chart theme (`chart-theme.ts`), with the look and the ECharts theme it gives, and the AG Grid theme built on it (`hooks/`), whether a widget is drawn in a report (`report-layout.ts`), the layout of the widgets that show one value, such as Text Output (`SingleValue.tsx`), what viewers changed in a dagboard's widgets, which outlives them (`view-state.ts`), the ECharts chart, the table, print table and rich-text components and the record's fields that the Form and the Card share (`custom/`), and helpers for charts, colors, columns, heatmaps, tables and records (`utils/`). ui-core imports some of them too |

## Inputs and visualizations

A config's `kind` says which a widget is, and its folder agrees:
- **An input** (`kind: 'input'`) has no layout, and its `outputs` are its value. Layout mode places it in an input panel: the dagboard's, a tab's or an output panel's.
- **A visualization** (`kind: 'visualization'`) has a `layout`, its size and place when it's added. Layout mode places it in an output panel's grid. Its `outputs`, when it has any, are what it sends back, such as a selected row or a Card's edited record, which make it act as an input too.

The type, `subType` in the config, is what a dagboard saves, so it never changes. Two widgets of a kind can't share one.

## Adding a widget

1. Add a folder under `inputs/` or `visualizations/`, named for the type in kebab case.
2. Write `config.ts` with `createWidgetConfig`, with the `kind` of its folder, and `widget.tsx`, whose default export draws it from the props `WidgetProps<typeof config>` gives. The config is data, the `widget` of a widget package's `widget.json` ([common/contracts](../../contracts/README.md#widget-packages)), so it holds no functions and nothing JSON can't, such as `NaN`:
   - a setting's input is named by its `type` and `container`, from the pairs the schema allows;
   - a setting's or slot's rules are its `schema`, a JSON Schema for its value, such as `{format: 'regex'}`, or a `pattern` with the `errorMessage` the form shows. A type's own rules, such as a `json` value that parses or a table's unique index, need none.
3. Give it an `index.ts` like the other widgets', and add it to `defaultWidgets` in `src/index.ts`.
4. Regenerate the widget catalogue, and copy it to ai-assistant, with the multi-user side's `widget-catalog.mjs` and `aicontracts.py` ([common/contracts/ai](../../contracts/ai/README.md)).

## Charts

The charts draw with Apache ECharts, and the Stock Chart with TradingView Lightweight Charts.
A chart's component is its `echarts.tsx`, or the Stock Chart's `lightweight.tsx`, which its `index.ts` loads.
The package holds no Highcharts, and never imports it (`no-highcharts` in `npm run check:boundaries`), so the single-user app ships none.
Their Highcharts implementations are in multi-user's `@microquant/widgets-highcharts`, under the same types, which an org's studio draws in their place once the org installs microQuant's Highcharts extension.
A chart reads what saved dagboards, the samples and the AI set in its Config, which holds Highcharts options, through `shared/utils/highcharts-config.ts`, so a dagboard draws the same with either.
They draw in the look `shared/chart-theme.ts` gives from the appearance, in light and dark.
ECharts takes it as its theme, and draws as SVG in a report and while a dagboard prints, so that a PDF keeps its charts as vectors.
Lightweight Charts takes its colours and fonts.
The bench in `singleuser/spikes/charts` measures them against Highcharts.

## The Stock Chart

The Stock Chart draws with TradingView Lightweight Charts (`stock-chart/lightweight.tsx`).
Its parts are in `stock-chart/lightweight/` beside it: the series' times and prices, the chart's options and series, the drawing and what it holds between drawings (`useLightweightChart.ts`), the drag, the rows it sends, and the views over the chart.
Lightweight Charts draws only on a canvas, so in a report and while a dagboard prints, the chart draws with ECharts' candlestick (`echarts.tsx`) as SVG.
Its legend is the ECharts charts' (`shared/custom/ChartLegend.tsx`), whose buttons hide and show each series.
Lightweight Charts' licence asks for TradingView's notice and a link on a page users reach.
An edition whose own page shows them, as the app's Licences page does, sets `ChartCreditsProvider` (`shared/chart-credits.ts`) to `page`, and the chart shows no logo.
Elsewhere, as in studio, the chart shows TradingView's logo, which links to TradingView.

## Imports

`@microquant/widgets` is `src/index.ts`. Every other file is an entry point too, by its path under `src/`: studio's without an extension, as `@microquant/widgets/shared/utils/colors-util`, and a workspace package's with one, as `@microquant/widgets/shared/utils/colors-util.ts`. Inside the package, imports are relative and name their extension.

## Rules

- **Layers:** it imports only `@microquant/model`, `@microquant/ui-kit` and `@microquant/contracts`, and never ui-core, which builds on it (`widgets-layers` in `npm run check:boundaries`). A widget reads what it needs of the app from a context the package defines and the app fills, as the charts read the appearance's theme from `ChartThemeProvider`, which ui-core's `AppearanceProvider` fills. The frames around the widgets, their placement in layout mode and the registry stay in ui-core.
- **UI libraries** are `peerDependencies`, which the edition installs: ui-kit's, and the widgets' own, ECharts, Lightweight Charts, AG Grid, Plotly, mantine-react-table-open, react-virtuoso and Tiptap's extensions among them. The workspace installs them as dev dependencies at studio's versions, and `npm run check:studio-versions` keeps them there. Pure helpers, such as `numeral` and `marked`, are dependencies.
- **Lint:** ui-core's, since the widgets came from there.

## Tests

`src/index.test.ts` checks that `defaultWidgets` lists every folder once, that each config's kind is its folder's and only visualizations have a layout, that each config is data, unchanged by JSON and a valid widget of a `widget.json`, that no two widgets of a kind share a type, and that each component loads, on jsdom. It also checks the settings whose schemas replaced functions, Gauge's and Image's, against what those functions took. The helpers in `shared/utils/` and the print table have their own tests, and the drill-down table's test draws it on jsdom, on screen and in a report. The Form's and the Card's tests draw them on jsdom and enter, check, send and edit a record as a user does; `record.test.ts` checks the record's fields and its wire format, a one-row table, through the model's converter.

`src/shared/custom/CustomRichTextEditor.test.tsx` loads the rich text editor with each tiptap package's named exports alone, as tiptap 3 publishes some, so a default import of an extension fails it.

## Run

From the repo root: `npm test --workspace @microquant/widgets`, or the whole workspace with `npm ci && npm run typecheck && npm run lint && npm test`.
