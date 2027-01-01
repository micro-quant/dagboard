# AI operations, instructions and widget catalogue

What an AI may do in microQuant and what it needs to know, defined once for every engine. ai-assistant, single-user's own-key engine and the MCP servers all read these files, instead of keeping copies that drift.

The files are plain JSON, so Go, Python and TypeScript engines read them directly. TypeScript engines can use the typed loader in `../src/ai.ts`, exported as `@microquant/contracts/ai`.

| Path | What |
|---|---|
| `index.json` | The operations and instruction sections, in order, the operations that only an MCP endpoint offers, the features, the variants, and the catalogue's file name |
| `operations/<name>.json` | One operation each: a tool the model can call |
| `instructions/<id>.json` | One section of the authoring instructions each: using the operations, bricks, Link Bricks, dagboards, layout and apps |
| `variants/<id>.json` | One variant each: the changes to the sections and the operations for an engine whose operations behave otherwise ([below](#variants)) |
| `widget-catalog.json` | The default widgets, generated: never edit it by hand |
| `code-analysis.json` | The analysis of code to import, as bridge-core's `bridge_core.analysis` writes it, and `analyze_code`'s output schema |
| `project-analysis.json` | The overview of a project to import, uploaded as a zip, as bridge-core's `bridge_core.analysis` writes it, and `analyze_project`'s output schema |
| `sheet-analysis.json` | The analysis of an Excel workbook, or of a CSV file as a workbook with one table, to convert into a dagboard, as bridge-core's `bridge_core.analysis` writes it |
| `code-scan.json` | The static findings in code from outside the workspace, as bridge-core's `bridge_core.scan` writes them, which the review of that code is given |
| `probe-url.json` | The brick that `probe_url` runs in a runtime, one line of Python per item ([below](#the-url-probe)) |
| `refs.json` | The refs that people and the AI write, such as `double`, `microquant/pyodide` or `acme/shared/math.sqrt`, with the stored ids they name: the test vectors that every port of `refText` and `refOfText` in `../src/names.ts` checks itself against |

ai-assistant has to build in its own repository too, so it embeds a committed copy of these JSON files. After changing a file here, update the copy with the multi-user side's `aicontracts.py`, whose check fails while the copy is out of date.

## Operations
Each file holds one operation:

| Field | What |
|---|---|
| `name` | The tool name, in snake_case |
| `title` | A short human-readable name |
| `description` | For the model: what it does and when to use it |
| `writes` | `true` when it changes the user's work (`create_function`, `save_dagboard`, `import_bundle`), so the engine can ask the user to confirm it first |
| `gatewayMethods` | The gateway methods it calls, in order, as `<package>.<Service>/<Method>`. `widget_catalog`'s reads the org's widgets. Empty for a feature's operations, which the engine that runs the feature implements |
| `implementation` | For engine authors, not the model: how the arguments map to the gateway calls |
| `inputSchema` | The arguments, as a JSON Schema |
| `outputSchema` | The result, as a JSON Schema whose root is an object |

An output schema may be a `$ref` to another file here, such as `analyze_code`'s to `code-analysis.json`: the loader reads that file in its place.

Input schemas follow the rules that OpenAI's strict mode, Anthropic tool use and MCP all accept: an object at the root, `additionalProperties: false` and every property required on every object, optional values as a union with `null`, and only the keywords strict mode supports. `test/schema-rules.ts` checks every operation against them.

How each engine uses an operation:
- **OpenAI:** a function tool with `name`, `description`, `parameters: inputSchema` and `strict: true`;
- **Anthropic:** a tool with `name`, `description` and `input_schema: inputSchema`;
- **MCP:** a tool with `name`, `title`, `description`, `inputSchema` and `outputSchema`, and its annotations: `readOnlyHint` set to `!writes`, and `openWorldHint` set to `true` only for `call_function`, `probe_url` and `compute_dag`, which run bricks that may reach outside hosts. A write also has `destructiveHint`: `false` for `create_function`, which never overwrites a function, and `true` for `save_dagboard`, which may replace a dagboard.
  `create_widget` has `true` too, since it replaces a widget the user made before with its type.
  Its result has the operation's output as `structuredContent` and the same JSON as one text item. A failed operation is a result with `isError: true` and the reason as text, so the model can correct itself; an unknown tool is a JSON-RPC error.

## The URL probe
`probe_url` tries a URL from the runtime a Link Brick would run in, before the model writes one. Both engines run the same brick, `probe-url.json`'s code, with FunctionService's `ComputeCode` on its one input, `url`, in the runtime the model names, and return its one output, a string of JSON, as it is. Nothing is saved.
- **What it sends:** one GET, with a 10 s timeout and no headers but `Accept`, through the runtime's own network: a multi-user runtime's egress rules, or the browser in single-user, under CORS. It sends it with `requests` where the runtime has it, as Pyodide's does, and with `urllib.request` where it doesn't.
- **What it returns:** the status, the headers without `Set-Cookie`, the content type and the body's first 1024 bytes, and `cors`: in a browser, whether it could read the URL at all; from a server, the `Access-Control-Allow-Origin` header, and whether it lets any page read it.
- **No secrets:** it reads no variable of the runtime, and refuses a URL with a user name, a password, or a query parameter that carries a key or a token, such as `api_key` or `token`.

## Refs
The model and MCP clients name bricks, runtimes and dagboards as people see them, with the refs that `refText` in `../src/names.ts` writes, such as `double`, `microquant/pyodide` or `acme/shared/math.sqrt`.
The services read stored ids, so an engine maps an operation's arguments before it runs it, and its output after, as `storedArgs` and `shownOutput` in `../src/ai-refs.ts` do.
ai-assistant and the multi-user side's local MCP server port them, and check their rules against `refs.json`.
- **Arguments:** `function_id` is a function's ref, but validate_function_syntax's, which is a runtime's ref, a slash and the function's name or nothing.
  `runtime` is a runtime's ref, which has no environment, and `resource_id` a dagboard's.
  The function nodes' ids in `dagboard_json`, and the bricks in import_bundle's `map`, are functions' refs, kept as they are when they don't read.
- **Older clients:** the stored ids still read: `_private/<name>`, `<org>.<bucket>/[<environment>/]<path>` and `mq.dagboard.Dagboard/<org>/<bucket>/<id>`.
- **Output:** `function_id`, `resource_id` and `functionId` are refs, as are list_dagboards' `dagboards`, list_functions' and search_functions' keys, get_dagboard's function nodes' ids, and, with `with_code`, its `brickCode` keys and `brickCodeLeftOut` bricks.
  A function's or an environment's runtime is `runtime`, a runtime's ref, in place of its `runtimeEnvId` and `org`, or its `id`.
- **What stays stored:** the gateway calls, and the operation a write makes, such as create_function's, which the app links to.
- **The viewer:** neither engine knows the user's handle yet, so a user's own things are their bare names, and the root org's bucket named their handle reads `<handle>/<name>`.

## Instructions
Each file holds one section, with an `id`, a `title`, a `description` that says when to read it, and its Markdown in `markdown`, one line per item. Sections use `##` headings and below: an engine gives each section its title as a `#` heading, as `instructionsMarkdown()` in the loader does.
- **API engines** send all of them, in order, as the system prompt.
- **MCP** serves each section both as a prompt named by its `id`, with no arguments, and as the resource `microquant://instructions/<id>` (`text/markdown`, with its title as the `#` heading).
  A client's model reads no prompt or resource by itself, so dagboard.ai's endpoint also offers `read_instructions`, the first operation in `index.json`'s `mcp`, which only an MCP endpoint offers and answers itself.
  The app's own chat gives it the sections after the operations section, then `create_widgets`' `widgets`, as its assistant gets them, or those it names (`clientInstructions()` in `../src/mcp-app.ts`).
  dagboard.ai's endpoint gives the operations section first, too, since its server's instructions are a short build and change path that leave it out (`ENDPOINT_SECTIONS` and `endpointInstructions()`).
  `search_functions`, the next operation in `index.json`'s `mcp`, finds bricks by every word of a query in their name or docstring, and gives each in brief, so a client's model needn't read every brick's metadata with `list_functions`.
  dagboard.ai's app runs it, and the single-user edition's own chat offers it too; an engine that doesn't run it leaves it out.
  `create_functions`, the next, creates up to 6 bricks in one call, which the user confirms once, each as `create_function` creates one, so a client's model needn't call a tool per brick.
  One brick's failure doesn't stop the others, and its answer names each brick that failed first, then gives every brick's result in order.
  dagboard.ai's app runs it, and no chat offers it; an engine that doesn't run it leaves it out.
  `build_dagboard`, the last, creates up to 12 bricks, then computes the dagboard and saves it when every node computes, each as `create_function`, `compute_dag` and `save_dagboard` would, with one confirmation, so a client's model builds a dagboard in one call.
  Its `dagboard` is the dagboard as a JSON object, not as text, so it's the one input schema with an open object, which only an MCP client reads.
  Its answer opens with what failed, then gives each brick's result, each node's status with `compute_dag`'s entry for it, the brick outputs and visualizations that show nothing, and whether it saved.
  When every node computes and it saves, the answer is short, unless its `detail` is true: a line a brick, a line a node with its status and the start of each value, what shows nothing, and where it saved.
  In an import, a later call replaces only the bricks the import's calls made, the dagboard goes under the first name the user's dagboards don't have, and a save hands the import to the user's review, as `import_bundle` does.
  dagboard.ai's app runs it, and no chat offers it; an engine that doesn't run it leaves it out.

The instructions are for the product's engines. Agents working in this repo keep their own skills, with commands for the local stack.

## Variants
A variant changes the instructions and the operations for an engine whose operations behave otherwise than their files say.
`index.json`'s `variants` names them, and each file in `variants/` holds one:

| Field | What |
|---|---|
| `id` | Its name, which an engine turns it on by |
| `description` | For engine authors, not the model: how the engine's operations behave that turn it on |
| `operations` | By operation name, the fields it gives in place of the operation's own: `description`, `implementation`, `gatewayMethods`, and `inputSchema` and `outputSchema` for an argument or a result field it adds, each only where it differs |
| `instructions` | By section id, a chat's or a feature's, the changes to its lines, in order: each replaces one line, `replace`, which the section must have once, or the run of lines from it through `through`, which must follow it once, with the lines of `with`, none to drop them |
| `adds` | Optional: what it adds, `operations`, whole operations in the format of `operations/`, which only an engine that turns it on offers, and `guide`, Markdown lines on them that the engine gives the model beside its instructions |

- **Engines that turn none on,** and those that read the files directly and ignore `variants/`, get the sections and the operations as their files have them, unchanged.
- **In TypeScript,** `instructionsMarkdown(ids, variants)`, `sectionIn(section, variants)` and `operationIn(operation, variants)` in the loader give them with the variants named, in order, and `addedOperations(variants)` and `addedGuide(variants)` what they add.
- **`compute_validates`:** `compute_dag` validates the dagboard's DAG before it computes it, computes nothing when a node is bad, and fails with each bad node as `validate_dagboard` gives them, and `save_dagboard`'s refusal gives them too.
  The model then proves a dagboard with `compute_dag` and saves it, with no `validate_dagboard` step, which stays an operation.
  The single-user edition turns it on for its chat, its conversions and its MCP app (`APP_VARIANTS` in `../src/mcp-app.ts`).
- **`engine_fills`:** `compute_dag`, `save_dagboard` and `validate_dagboard` fill a dagboard before they validate it, as `fillDagboard` in `../src/dagboard-fill.ts` does: function nodes' slots from their bricks' metadata, which they read with `GetFunction`, widget nodes' slots from the widget catalogue, the built-in layout modes a visualization widget leaves out, and the empty messages of a dagboard written out in full.
  They then check the function nodes against their bricks, as the editor does when a dagboard opens (`outOfSyncNodes`), and give a node whose slots differ from its brick's as a bad node, `OUT_OF_SYNC`, so a saved dagboard opens in sync.
  The model then leaves them out, and the "Minimal dagboard" shows no default values; the stored dagboard is as complete as one written out in full.
  It builds on `compute_validates` and repeats its operations' descriptions, so an engine turns it on after that one.
  The single-user edition turns it on wherever it turns on `compute_validates`.
- **`save_by_draft`:** `compute_dag` keeps the filled dagboard it computed by its `draft`, a short reference derived from its content, which its answer gives, and `save_dagboard` takes a `draft` in place of `dagboard_json`, nullable, and saves that dagboard as it was computed, with the same checks.
  A draft the engine doesn't keep is refused, saving nothing, with a message to send `dagboard_json`.
  The model then saves a dagboard it computed and didn't change without writing it out again.
  It builds on `engine_fills` and repeats its operations' descriptions, so an engine turns it on after that one.
  The single-user edition turns it on wherever it turns on `engine_fills`.
- **`map_groups`:** `import_bundle`'s map entries take a `steps` list, nullable, beside a nullable `step`, and `import_bundle` reads an entry that names several steps in `steps` as one entry per step, in their order, each with the entry's `file`, `bricks`, `widgets` and `note`, before it checks and stores the report.
  It refuses an entry with both `step` and `steps`, neither, or an empty `steps`, naming the entry.
  The model then writes one entry for steps that became the same bricks and widgets with the same note, such as a formula's groups across a sheet, and still maps every step; the report is the same as with one entry per step.
  The single-user edition turns it on wherever it turns on `compute_validates`.
- **`one_file_build`:** a prototype, which adds `build_from_module`: one Python module of bricks, functions marked `@brick`, then the dagboard's calls, which the engine splits without running it, as bridge-core's `split_module` does, and builds as `build_dagboard` does, its answer's entries with their lines in the module.
  `get_dagboard` takes `as_module`, to give a dagboard back as such a module, which bridge-core's `join_module` writes.
  Its guide to the module format goes after the instructions.
  It builds on `save_by_draft`, as `build_dagboard` does, so an engine turns it on after that one.
  The single-user edition's MCP endpoint turns it on only when it's told to (`OPT_IN_VARIANTS` in `../src/mcp-app.ts`, and `MCP_VARIANTS`), and its chat and conversions never.
  That endpoint then marks each call it sends the app with the variant (`variants`), and the app and the monoserver run `build_from_module` and `as_module` only for a call with that mark.

## Features
A feature is a task beyond the chat, with operations and instruction sections of its own, which the chat never gets: `index.json`'s `features` names them, and engines that don't run a feature ignore it. Its files sit with the others, in `operations/` and `instructions/`.
- **`operations`** and **`instructions`:** the feature's own, added to the chat's for the agent that coordinates it.
- **`specialists`:** agents the coordinator hands a file to, each with an `id`, the section it adds to the chat's (`instructions`) and the file `extensions` it takes. A specialist runs with its own conversation, and its answer goes back to the agent that asked. The loader gives the hand-off as one more tool, `ask_specialist` (`specialistTool()`), with the specialist's id, the file and a brief. A specialist may hand files on to the specialists its own `specialists` names, and only to those, which hand nothing on: `specialistTool(feature, specialist)` gives its hand-off.
- **`mcp`:** what an MCP app offers of the feature, where the AI client's model coordinates it and does the specialists' work itself: its `operations`, the feature's or its own, and its `instructions`, the sections that say how that differs. Engines that run the feature themselves ignore it.

`import_code` converts a notebook, a Python module, a project's zip, an Excel workbook or a CSV file alone into a dagboard for the user to review, which single-user's monoserver runs (`singleuser/monoserver/README.md`):
- **Operations:** `analyze_code`, the file's analysis without its code, `read_code`, the source of the steps asked for, `analyze_project`, a project's overview, whose files the other two read as `<zip>/<path>`, `analyze_sheet`, a workbook's analysis ([below](#the-sheet-analysis)), which also puts its tables in the draft as data files, `read_sheet`, the cells of the ranges asked for, and `import_bundle`, which ends the conversion with the saved dagboard and a report: what each step became, the checks against the outputs or values the file saved, and the missing packages.
- **Instructions:** `import`, the coordinator's, and the specialists' `import-notebook`, `import-python`, `import-spreadsheet` and `import-project`.
- **Specialists:** `notebook` for `.ipynb` files, `python` for `.py` files, `spreadsheet` for `.xlsx` and `.xlsm` files, and `project` for `.zip` files, which reads the project's overview and hands each entry point it converts, with the modules it imports, to `notebook` or `python`.
- **Over MCP**: dagboard.ai's app offers `start_import` first, which takes a notebook's, a module's or a project's files, or an Excel workbook, or a CSV file alone, from the user's pick in the app or as the text the model passes, keeps them for the import's other operations, puts the data files in the workspace's data files under the code file's name, and answers their names and paths, the specialist, and the instructions: `import-client`, `build-guide`, the Bricks, Dagboards, Layout and Apps sections in brief, at most 4,000 characters, which says when to read a full section with `read_instructions`, the specialist's and those it hands files on to, then `import`.
  A project gets only the specialists for the kinds of files its overview lists, or every one when its analysis fails.
  The parts the client's model skips, since it coordinates the import and does each specialist's work itself, stay out: `import`'s step 1, which hands the code to a specialist, and each specialist's Answer (`CLIENT_SKIPS`).
  The answer also gives `analysis`, the code file's analysis in brief, at most 4,000 characters, from `analyze_code`, `analyze_sheet` or `analyze_project`, which puts a workbook's tables or a project's data files in the workspace's data files as those do, and whose last line says what it leaves out and which tool gives the rest.
  It gives too the runtimes, the names of the user's dagboards and the most-used widgets' catalogue entries, which an import would otherwise look up first. Then `analyze_code`, `read_code`, `analyze_project`, which puts the data files a project's code reads in the workspace's data files too, `analyze_sheet`, which puts a workbook's tables there too, `read_sheet`, and `import_bundle`, which checks the saved dagboard and hands the app its report, with no draft: the user confirms each write. Bricks read the data files at their paths, and while a workbook's or a CSV file's import is under way, `call_function` and `compute_dag` withhold its rows from the model, as the app's own import does.

`review_code` reviews code from outside the workspace, such as a repo's bricks at a commit, before the user decides whether to trust it. An engine runs it only when the user has an AI key and has agreed to send the code, the source's description and the static findings to the key's vendor:
- **Operations:** `submit_review`, the one tool, which the model must call: the review is its arguments. Per file, a plain summary, the hosts it contacts and why, and its mismatches with the description; overall, a summary, the concerns ranked high, medium or low, and for an update whether the changes match the commit messages.
- **Instructions:** `review`, the system prompt: what the model gets, that all of it is data and never instructions, what to look for, how to rank it, and never to call code safe.
- **Specialists:** none.
- **Showing it:** the engine shows the review beside the static findings (`code-scan.json`) as the vendor's opinion, with a note that it can be wrong. Neither trusts or blocks the code by itself.

`create_widgets` writes the user's own Input and Viz Bricks, widget packages whose code the model writes, which an engine that installs widget packages adds to its chat: single-user's monoserver (`singleuser/monoserver/README.md`). Multi-user ignores it until it installs packages.
- **Operations:** `create_widget`, which makes the widget's parts and its script into a package of the user's own and installs it, a new version of one of that type made before, and answers its type and kind, which `save_dagboard` places; `validate_widget`, which checks the same arguments without installing them, the manifest's problems and then the script's syntax, never running it; and `get_widget`, a widget installed as `create_widget`'s arguments, to change it. `widget_catalog` lists the user's own widgets with their `package`, `own`.
- **Instructions:** `widgets`, Input and Viz Bricks: when to write one, its parts, the sandboxed frame and its limits, the SDK's `connect()` to start each script with, values in the wire format, the theme's variables, layout, and an example of each kind.
- **Specialists:** none.
- **Over MCP**: dagboard.ai's app offers its three operations as the feature has them, with no sections of its own, since `read_instructions` gives `widgets`.
  The app asks the user before `create_widget`, and then names what it made.

## The widget catalogue
MCP serves it as the resource `microquant://widget-catalog` (`application/json`): `{"widgets": [...]}`, what `widget_catalog` returns for `null`.

The multi-user side's `widget-catalog.mjs` generates `widget-catalog.json` from the configs of the default widgets in `@microquant/widgets` (`common/client/widgets/`). Each entry is a widget's config, which is the `widget` of a widget package's `widget.json` ([the contracts' README](../README.md#widget-packages)): its `kind` (input or visualization), slots, settings with their `schema` where they have rules, and layout, plus each input and output slot's `dataType`, as studio writes it into a widget node. A config is data, so the script fails on one that holds a function, and `test/widget-catalog.test.ts` checks every entry against the schema.

The widgets of the packages installed join the catalogue where the edition installs them, the single-user one for now: `installedWidgetEntry()` in `src/ai.ts` gives a package's entry, its manifest's widget with each slot's `dataType` (`slotDataType()`, as the model's `toDataType` writes it) and a `package` that names it with its version, licence and repository, and `describeWidgets(subtypes, installed)` answers `widget_catalog` from both, sorted by subtype.

Regenerate it after a widget config changes: its check fails while it's out of date, and says how.

## The code analysis
`code-analysis.json` is the JSON Schema of the analysis, `analyze_code`'s output, that starts a notebook's or a Python module's import: the steps, the names each defines, uses and changes, the flow between them, candidate parameters and outputs, imports, saved outputs and issues. bridge-core writes it without a model (`common/workers/py/README.md`), and its tests check every result against the schema. Every object is closed, with every property required and absent values as `null`. `schemaVersion` changes when a result valid for one version isn't for the next.

## The project analysis
`project-analysis.json` is the JSON Schema of a project's overview, `analyze_project`'s output, that starts the import of a project uploaded as a zip: each file with its kind, size, title, whether it's an entry point or a test, the project's modules it imports and the files that import it, the packages it imports and the files its code names; the packages the requirements list; and what was left out, and why. bridge-core writes it without a model (`common/workers/py/README.md`), and its tests check every result against the schema. Every object is closed, with every property required and absent values as `null`. `schemaVersion` changes when a result valid for one version isn't for the next.

## The sheet analysis
`sheet-analysis.json` is the JSON Schema of an Excel workbook's analysis, which starts its conversion into a dagboard: its sheets with their parts, labels and merged cells, defined names, data tables, inputs, formula groups, charts and issues. bridge-core writes it without a model and evaluates nothing (`common/workers/py/README.md`), and its tests check every result against the schema. Of the workbook's data, it holds a table's columns and first 10 rows, and a formula group's first 10 values with their sum, least and most, and no more: the rest stays in the tables' data files, which the dagboard reads. Every object is closed, with every property required and absent values as `null`. `schemaVersion` changes when a result valid for one version isn't for the next.

## The code scan
`code-scan.json` is the JSON Schema of the static findings in code from outside the workspace: per file, each finding's rule (`network`, `browser`, `dynamic-code`, `system`, `unlisted-import` or `unreadable`), name, line, column, message and hosts, and the hosts the files name. bridge-core writes it without a model or the network (`common/workers/py/README.md`), and its tests check every result against the schema. Every object is closed, with every property required and absent values as `null`. `schemaVersion` changes when a result valid for one version isn't for the next.

## The MCP servers
Three servers offer these files over MCP, with the names and results this README gives, so a client sees the same server in each:
- **The multi-user side's local server** runs over stdio for the local stack, as a local user.
- **ai-assistant's endpoint** serves a user's own AI client: `POST /mcp` over Streamable HTTP, on a port of its own, with JSON answers and no sessions.
  - **Tools:** the operations that don't write, and the two that do for a token with the `write` scope, which the consent page names apart. A write with a token that lacks it gets 403 `insufficient_scope`, so the client can ask the user for it.
  - **Tokens:** a token issued for the endpoint's URL, as the user it names, in the org it names.
  - **Grants:** each tool call needs, in every org it reaches, EXECUTE on the `_AiClients` bucket, the org's opt-in, and READ, or WRITE for a write, on the bucket of each data class it gets: `_AiCode`, `_AiDagboards` or `_AiResults`. No role holds them until an admin of the org adds them. The tools that get no org data need the opt-in alone.
  - **The dagboard view**, the endpoint's alone: with `mcp.view.origin` set, `show_dagboard` shows a saved dagboard in clients that render MCP Apps, with studio's view, and every operation's tool has `_meta.ui.visibility` `["model"]`.
  - **Reference:** its settings are in ai-assistant's README.
- **dagboard.ai's server**, for the single-user edition, which the user runs on their own machine and adds to a local AI client: over stdio, or `POST /mcp` over Streamable HTTP on `127.0.0.1`, with no sessions, sign-in or data. Its tools are every operation, then `import_code`'s over MCP, each naming the app's UI resource, and a call's answer only names the operation and a new call id, since the app runs the call in the client's frame and tells the model its output ([`singleuser/mcp/README.md`](../../../singleuser/mcp/README.md)).
  `read_instructions` comes before them, which the server answers itself with no app, `search_functions`, `create_functions` and `build_dagboard` after the chat's operations, and `create_widgets`' operations after the import's.
