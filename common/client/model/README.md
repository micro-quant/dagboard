# model

The dagboard model that studio and the single-user app share, as the `@microquant/model` workspace package: what a dagboard and its widgets are, and how they convert to and from the gateway's JSON, with no React, Mantine or DOM. Studio imports it as [common/client's README](../README.md) describes.

| Folder in `src/` | What |
|---|---|
| `dashboards/types/` | The dagboard's types: `DashboardWrapper`, `SettingInfo`, the widget variables of `LatestWidgetConfig`, and `SearchMetadataJson`, which api-core re-exports |
| `dashboards/utils/converters/` | The converters between the gateway's JSON and the model, `dashboard-converter` first among them, and `frame-value-converter`: an outside widget's slots in the wire format, and the outputs it sends back read by their types |
| `dashboards/utils/` | The helpers on a wrapped dagboard: aliases, cycles and time series, `variable-error.ts`, which checks a variable's value, and `brick-api.ts`, the brick API check: which function nodes are out of sync with their bricks, from a dagboard's model or a DAG's JSON alone, and whether a brick's API changed between two releases of its library |
| `dashboards/widgets/` | `WidgetRegistry.ts`: the widgets an app has, found by kind and type, which the converters are given rather than import. The default widgets' configs are in [`@microquant/widgets`](../widgets/README.md), which builds on this package |
| `core/` | The converters of function metadata and wire values, and the pure helpers they use: dates, default data, tables and scalar maps |
| `core/i18n/` | The app's languages: `t()`, which translates the app's text, the user's language, formats and time zone, the format helpers on `Intl`, the pseudo-locale, and the catalog check |

## Imports

Every file is an entry point, imported by its path under `src/` with no extension:

```ts
import { toDashboard } from '@microquant/model/dashboards/utils/converters/dashboard-converter/dashboard-converter';
```

The paths are the ones the files had under studio's `src/features/`, without `features/`, so moving a file from studio changes only its imports' prefix. Inside the package, imports are relative and end in `.ts`.

## Rules

- **No UI:** no React, Mantine, Emotion or Tabler, and no `.tsx`. The `lib` is `ES2022`, with no DOM. `npm run check:boundaries` fails on a UI import (`model-no-ui`).
- **Workspace packages:** it imports only `@microquant/contracts` (`model-only-contracts`). api-core and the UI packages build on it.
- **Dependencies:** `lodash-es`, `moment` and `uuid`, at studio's versions, since studio imports this package.

## Languages

The app's text goes through `t()` in `core/i18n/locale.ts`:
- **English is the source:** the English text stays in the code as the message, in ICU's message syntax (`message.ts`), and it is the key of the other languages' catalogs. English needs no catalog.
- **Catalogs** are JSON files in `core/i18n/catalogs/`, one per language, each loaded only when its language is chosen. A message a catalog lacks shows in English.
- **The single-user app offers** each language that has a catalog. Studio loads none, so it stays English.
- **A message is whole:** a sentence is one message, with `select` or `plural` for its variants, never pieces joined in code. Links and other React nodes go in its placeholders through ui-kit's `tNodes`.
- **Text kept in a module constant** is a function or a getter that calls `t`, so it follows the language.
- **Lists in a sentence,** such as "A, B or C", go through `formatList`, in the chosen language.
- **Text whose formats were fixed** before there was a choice, such as a billing day's en-GB "22 November 2026", keeps them through `formatsOr` until a user picks formats or another language.
- **The choice** of language, formats and time zone is the user's, per device: the edition keeps it and calls `chooseLocale` before it renders. ui-kit's `useT` renders a component again when it changes.
- **Numbers, dates and times** go through `numberFormat` and `dateTimeFormat`, in the chosen formats and time zone. "Same as language" is the browser's locale in English and in the browser's own language, and otherwise the chosen language in the browser's region.
- **Formats written in English's,** such as a table column's numeral `0,0.00`, get the chosen formats' separators through `numberSeparators` once a user picks formats or another language.
- **Times entered and shown** in moment formats go through `core/utils/date-utils.ts` (`dateToLocalText`, `parseLocalText`, `wallClock`), in the chosen time zone. A time stays one instant, in UTC across the bridge.
- **Dates,** such as a date input's day, travel as the day's start in UTC and show as that day in any time zone, so a brick gets the same values whatever the setting.
- **The pseudo-locale,** `en-XA` (`pseudo.ts`), is for dev and test builds only.

## Widget variables

`NamedVariable` in `LatestWidgetConfig.ts`, a field of a widget's settings, is generic in its UI: `NamedVariable<U extends VariableUi = PlainUi>`. The plain variables of the configs have string labels and no component. Studio's forms use `FormVariable`, `NamedVariable<FormUi>` in `CommonForm.types.ts`, whose labels are React nodes and which can carry a Mantine component, swatch and width.

The plain variables are data, as a widget package's `widget.json` holds them ([common/contracts](../../contracts/README.md#widget-packages)), so they have no functions either:
- **Their rules** are a `schema`, a JSON Schema for the value, such as `{format: 'regex'}` or a `pattern` with an `errorMessage`. `PlainUi` forbids `isValid`, a check written as code, which only a form's own fields (`FormUi`) may have.
- **A type's own rules** need no schema: a `json` value parses, a scalarmap's keys are unique, and a series' or dataframe's index is unique with a row for every combination of its values.
- **`variableError`** in `dashboards/utils/variable-error.ts` checks a value against the type's rules, then a form's `isValid`, then the `schema`. The node editor, CommonForm and the functions page validate with it.

## Tests

dashboard-converter's test also converts every dagboard in the mq-init fixtures that both editions share, `common/conformance/fixtures`, which it reads at run time; where that folder is missing, as in a sync of this package on its own, those cases are skipped. It takes the default widgets' configs from the widget catalogue in `common/contracts/ai/`, which is generated from `@microquant/widgets`, since this package can't import that one.

## Run

From the repo root: `npm test --workspace @microquant/model`, or the whole workspace with `npm ci && npm run typecheck && npm run lint && npm test`.
