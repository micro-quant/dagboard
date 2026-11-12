# api-core

The backend ports through which shared UI code reaches its backend, as the `@microquant/api-core` workspace package. Studio implements them over the API gateway (its `src/api/backend-http`) and the single-user app over postMessage to its monoserver (`singleuser/client/backend-worker`). Studio imports this package as [common/client's README](../README.md) describes.
The ports are declared one concern to a module in `src/ports/`, such as `src/ports/storage.ts` for `WorkspaceStorage`, and `Backend`, which gathers them, in `src/ports/backend.ts`.
`src/ports.ts` re-exports them all, and the package's entry re-exports them from it.

| Port | Methods | Gateway methods |
|---|---|---|
| `DagCompute` | `compute`, `computeStream` (async iterator), `validate` | `mq.dag.DagService/` `Compute`, `ComputeAsync`, `Validate` |
| `FunctionCatalog` | `list`, `get`, `saveTemp`, `deleteTemp`, `validateSyntax`, `run`, and for code that isn't saved, `describeCode` and `runCode` | `mq.faasd.FunctionService/` `ListFunctions`, `GetFunction`, `SaveTmpFunction`, `DeleteTmpFunction`, `ValidateSyntax`, `Compute`, `DescribeCode`, `ComputeCode` |
| `DagboardRepository` | `get`, `put`, `delete`, `listSummaries` | `mq.object_store.SimpleObjectStore/` `GetObject`, `PutObject`, `DeleteObject`, `ListObjects` on `mq.dagboard.Dagboard` |
| `SettingsRepository` | `getUserSettings`, `saveUserSettings`, `getAppearance`, `saveAppearance`, `deleteAppearance` | `SimpleObjectStore` on `mq.settings.UserSettings`, and on the appearance as the edition keeps it: inside the org's settings object in studio, as an `mq.settings.Appearance` in backend-worker |
| `Assistant` | `createThread`, `ask` (which resends the conversation when the backend doesn't know the thread), `history`, `suggestCode` | `mq.ai_chat.AiChatService/*`, and `FunctionService/SuggestFunctionCode` |
| `RuntimeCatalog` | `list` | `mq.cluster_interface.ClusterInterfaceService/` `ListRuntimeEnvironments` and `ListRuntimeEnvironmentDetails` |
| `Bundles` (single-user only) | `export`, `exportRepo`, `preview`, `import`, `pushRepo` | `singleuser.Bundles/` `Export` (`exportRepo` with `share`), `Preview`, `Import`, with the bundle as bytes, and `PushRepo`, with the host's token in its metadata |
| `Sources` (single-user only) | `readRepo`, and where the browser has a folder picker, `pickFolder` | `singleuser.Bundles/ReadSource`, which reads a repo on GitHub or GitLab or a folder, never a zip, into a bundle that `Bundles` previews untrusted and imports, or updates its dagboards from, with `listSources` and `update`. `readRepo`'s `since` adds the commit messages since the commit the user trusted |
| `AssistantKey` (single-user only) | `status`, `set`, `clear` | None: it adds the user's AI key to the metadata of `Assistant`'s AskQuestion and SuggestFunctionCode, `CodeImport`'s Convert and `CodeReview`'s Review |
| `HostTokens` (single-user only) | `status`, `set`, `clear`, each for a host | None: it adds the user's token for the repo's host to the metadata of `Bundles`' PushRepo |
| `CodeImport` (single-user only) | `convert`, and on a backend that reads repos, `convertRepo` | `singleuser.CodeImport/Convert`, a stream of the conversion's operations and its result |
| `CodeReview` (single-user only) | `scan`, `review` | `singleuser.CodeReview/` `Scan` and `Review` |
| `Widgets` (single-user only, for now) | `list`, `remove`, and `sources` (`PackageSources`: `list`, `add`, `remove`, `install` by name from one, and `check`, which checks one without installing it, so its code's scan shows first), where the user chooses them, and `publishers` (`AllowedPublishers`: `list`, `add`, `remove`) | `singleuser.Widgets/` `List`, `Remove`, `ListSources`, `AddSource`, `RemoveSource`, `InstallFromSource`, `CheckFromSource`, `ListPublishers`, `AddPublisher`, `RemovePublisher` |
| `Snapshots` (single-user only) | `get`, `preview`, `keepPreview` | `SimpleObjectStore/GetObject` on `mq.dag.DagResults`, with NOT_FOUND as null; GetObject and PutObject on the dagboard's picture, a `google.protobuf.Struct` under `preview/<id>` |
| `WorkspaceStorage` (single-user only) | `status`, `persist`, and where the browser can keep the workspace in a folder, `chooseFolder`, `allowFolder`, `useBrowser`, `upgradeFolder` | `singleuser.Storage/Status` for `status`'s location and folder, and `UseFolder`, `Sync` and `UseBrowser` for the folder's methods. The rest, and `persist`, from the window's StorageManager |

## Bundles

`Bundles` exports the workspace, or chosen dagboards, as a bundle, a zip of bundle format v1 (`singleuser/monoserver`'s README), previews what importing one would do, and imports one, replacing or skipping the ids that already exist. `exportRepo` gives the whole workspace as a repo to share: the files git commits, under one folder named after the workspace's library. Only the single-user edition has it, so it's the optional `bundles` of `Backend`: **backend-http has no `Bundles`**. Its methods are the single-user edition's own, `singleuser.Bundles/<Method>`, with no gateway method or proto, so their names can't collide with a gateway method. Their requests and answers are declared in `@microquant/contracts/bundles`, and the bundle crosses the port as a `Uint8Array`, not as base64 JSON.

## AssistantKey

`AssistantKey` keeps the user's own AI key, with which the single-user assistant calls the vendor. Only the single-user edition has it, as the optional `assistantKey` of `Backend`, beside `bundles`: **backend-http has none**, since multi-user's assistant has its own keys.
- `status()` gives the vendor, the model, whether a key is set and whether "Remember on this device" is on, and never the key. Nothing gives the key back.
- `set({ key?, vendor?, model?, remember? })` changes what it names and gives the new status. An empty key or model, or a vendor `@microquant/contracts/assistant` doesn't list, rejects with `INVALID_ARGUMENT`. Turning Remember off keeps the key for this session only.
- `clear()` removes the key, from every tab of the app, and keeps the other settings.
- The key travels only in the metadata of `Assistant.ask`'s AskQuestion, the resend included, `Assistant.suggestCode`'s SuggestFunctionCode, `CodeImport.convert`'s Convert and `CodeReview.review`'s Review: `ai-key`, with `ai-vendor` and `ai-model`. `@microquant/contracts/assistant` names them, the vendors and their names, and the default models.

## HostTokens

`HostTokens` keeps the user's own tokens for the git hosts the workspace is pushed to, GitHub and GitLab, one per host, as `AssistantKey` keeps the AI key. Only the single-user edition has it, as the optional `hostTokens` of `Backend`.
- `status(host)` says whether a token is set and whether "Remember on this device" is on. Nothing gives a token back.
- `set(host, { token?, remember? })` and `clear(host)` work as `AssistantKey`'s do.
- A token travels only in the metadata of `Bundles.pushRepo`'s PushRepo, as `mq-host-token`, and only the token of the repo's host.
- A repo may have a token of its own, beside its host's, where `repoStatus`, `setRepo` and `clearRepo` are there: a git source's repo, or the one the workspace is kept in, by its host and path.
  Every call to that repo sends it in place of the host's, and a push to it carries it in `mq-host-token`.
  It has its own "Remember on this device", which is the host's until set, and `clearRepo` falls back to the host's token.

## CodeImport

`CodeImport` converts a notebook or a Python module into a dagboard with the assistant and the user's own key. Only the single-user edition has it, as the optional `codeImport` of `Backend`: **backend-http has none**.
- `convert({ code, data, prompt }, onOperation, signal?)` sends the code, the data files it reads and the user's prompt, each file as its name and a `Uint8Array`, to `singleuser.CodeImport/Convert`. It calls `onOperation` with each of the assistant's operations as it runs, and resolves with the result: the assistant's answer and, when it made a dagboard, the bundle to review and its report, of what each step of the code became and the checks against its saved outputs. Nothing is saved until the bundle is imported with `Bundles.import`.
- `convertRepo({ repo, data, prompt }, onOperation, signal?)`, which only the single-user edition has, converts the project in a public GitHub repo, or in a folder of it, from its URL, in place of the code. Its result's `source` names the repo, the ref, the commit and the folder it read.
- It rejects as a stream does, with the `google.rpc.Status`, the stream's error or `INTERNAL` when the stream ends with no result; an aborted call rejects with the signal's reason.
- `CODE_IMPORT_LIMITS` gives the extensions, files and sizes it takes, so a form can refuse the rest before the call. The monoserver declares the method and its limits in `@microquant/contracts/code-import`, which studio doesn't load, so `src/ports/code-import.ts` and `src/code-import.ts` write them out and backend-worker's tests check that the two agree.

## CodeReview

`CodeReview` checks the Logic Bricks and widgets of code from outside the workspace before the user trusts it. Only the single-user edition has it, as the optional `codeReview` of `Backend`: **backend-http has none**. Neither check trusts or blocks the code: the user decides.
- `scan(files, modules?, signal?)` sends Python files, and widgets' scripts and stylesheets, each as its path and text, to `singleuser.CodeReview/Scan`, and resolves with the static findings, read without running the code, with no key and no network: each finding's rule, line and message, and the hosts the files name. `modules` are the top-level modules the Python files may import besides the runtime's and their own, such as the rest of a repo's when only an update's changed files are given.
- `review(request, signal?)` sends the files, their findings, the source's title and description and, for an update, its diff and commit messages to `singleuser.CodeReview/Review`, with the user's key, and resolves with the AI vendor's review: a summary, each file's summary, hosts and mismatches with the description, and concerns ranked high, medium or low. Call it only once the user has agreed to send all that to the vendor. Without a key it rejects with `FAILED_PRECONDITION` and `AI_KEY_MISSING`.
- Both reject as unary calls do, and an aborted call rejects with the signal's reason.
  `CODE_REVIEW_LIMITS` gives the characters a scan and a review take, and `isWidgetCode` whether a scan reads a file as a widget's script or stylesheet.
  The monoserver declares the methods, the limits and `isWidgetCode` in `@microquant/contracts/code-review`, which studio doesn't load, so `src/ports/code-review.ts` and `src/code-review.ts` write them out and backend-worker's tests check that the two agree.

## Widgets

`Widgets` keeps the outside widget packages installed: `.tgz` files with a `widget.json` and the files it names ([contracts](../../contracts/README.md#package-files)), each installed by its name from a source, never from a file the user picks. Only the single-user edition has it for now, as the optional `widgets` of `Backend`, until the multi-user edition installs them per org: **backend-http has none**, so studio's registry has the default widgets alone.
- `list()` gives each package installed, by name, with its record: its pin, `{name, version, sha256}`, the file's size, where it came from, such as `registry.npmjs.org/@acme/candlestick`, and when it was installed. A package that passed its check has its `pkg`, the manifest with its script's and stylesheet's text, and one that didn't has a `problem` instead.
- `remove(name)` removes one, and rejects with NOT_FOUND when it isn't installed.
- `publishers`, beside `sources`, are the publishers the user allows packages from: `list()`, `add('npm', publisher)` for an npm scope, `@acme`, or an npm user's name, which resolves with it in lower case, and `remove('npm', publisher)`.

## Snapshots

`Snapshots` reads a dagboard's snapshot: the `mq.dag.DagResults` it last computed, which the single-user workspace keeps under the dagboard's id, and which a bundle carries. The dagboard page shows it as the dagboard opens, before its first compute ends. Only the single-user edition has it, as the optional `snapshots` of `Backend`: **backend-http has none**, so studio's dagboards open as before. `get(ref)` resolves with the snapshot, without its `@type`, or with null when the dagboard has none. A snapshot always matches its dagboard's DAG, since the monoserver deletes it whenever the dagboard is saved or deleted.

It keeps each dagboard's picture too, for the home's cards: an SVG of its first chart, which the single-user app draws when the dagboard is saved after a compute. `preview(ref)` resolves with the SVG, or null when the dagboard has none, and `keepPreview(ref, svg)` keeps it in place of any it had. A picture outlasts the dagboard's saves, and goes with the dagboard when it's deleted or an import replaces it.

## WorkspaceStorage

`WorkspaceStorage` says where the single-user workspace is kept, and asks the browser to keep it. Only the single-user edition has it, as the optional `storage` of `Backend`: **backend-http has none**, so studio's Settings drawer shows no storage rows.
- `status()` gives `{location, folder?, persisted, usage?, quota?}`. `location` is where the monoserver's storage driver keeps the workspace, which `singleuser.Storage/Status` answers at each call: `'browser'`, the origin's IndexedDB, or `'folder'`, there and in a folder on the device. With a folder, `folder` gives its `name`, the `access` the browser gives the app, its `lastSync`, the `conflicts` copies in it, the files the last sync `skipped`, `missing` while the last sync found it gone, and `upgrade` while it keeps the workspace in the earlier releases' layout, which doesn't sync until it's upgraded. `persisted` says whether the browser keeps the data when storage runs low, and `usage` and `quota`, where the browser gives them, are for the whole site, the app's offline files included: the window reports those. `status()` rejects when the call to the backend fails, as other ports' calls do.
- `persist()` asks the browser to keep the data, and resolves with whether it does. It never rejects: where the browser can't be asked, it gives false.
- Where the browser can keep the workspace in a folder too, as Chromium on desktop can, the port has four more methods, which a click calls, since the browser asks the user. Each resolves with the new status, and rejects with the backend's error `Response` when the backend refuses:
  - `chooseFolder()` shows the folder picker and keeps the workspace in the folder chosen too, syncing it at once. It resolves with undefined when the user closes the picker;
  - `allowFolder()` asks the browser for access to the folder again, as it wants on a later visit, and syncs the folder once it's given;
  - `useBrowser()` keeps the workspace in the browser only, and leaves the folder its files;
  - `upgradeFolder()` upgrades a folder whose status says `upgrade` to the workspace's repo layout, after copying its old files to its `conflicts/` folder, and syncs it.

## Managed AI credits

`@microquant/api-core/managed-ai` reads a subscriber's managed AI credits, which the single-user assistant is charged to, from the account service's `GET /v1/ai/credits` ([the contract](../../contracts/src/managed-ai.ts)).
- `managedCredits(send)` answers them as the assistant port's `AssistantCredits`, in credits rather than the ledger's millionths (`assistantCredits`); the caller's `send` adds its sign-in.
- A refusal, or an answer that isn't credits, rejects with `UNAVAILABLE`, as the gateway's error `Response`, with the service's words where it gave some.

## Types

Values are the gateway's JSON, typed by the JSON types of `@microquant/contracts`. Where a port carries an enterprise message, its type is generated from the subset of its proto that both editions serve ([contracts](../../contracts/README.md#the-subsets)): `ObjectMetadata`, `NamedObjectMetadata` and `SearchMetadata` from `object_store_subset`, and the `ChatThread`, `ChatMessage`, `ChatOperation`, `HistoryMessage`, `CreateThreadResponse`, `AskQuestionResponse` and `GetChatHistoryResponse` of `ai_chat_subset`, which `@microquant/api-core` re-exports.

## Errors

A call that fails rejects as the gateway's generated client does: with a `Response` whose JSON body is the `google.rpc.Status` and whose `error` field holds it too, so studio's `rpcCodeFromResponse` keeps working. A backend without HTTP builds it with `errorResponse(status)`. A stream throws the status of an error part way through, and an aborted call rejects with the signal's reason. `statusOfRejection(reason)` reads the status back from either, and `errorInfoOfRejection(reason)` the reason and domain of the `google.rpc.ErrorInfo` in its details.

## Contract tests

`@microquant/api-core/contract` has one suite per port, which any implementation runs from its own tests. Each connects the implementation to a `FakeGateway`, a fake backend that answers gateway methods and records every call, and checks:
- that each method calls the gateway methods backend-http calls, with the same bodies and metadata (the org of `ask` as `mq-org`), and gives back what they answer. The appearance is the exception, since each edition keeps it as it chooses: the fake keeps the objects stored, and the suite checks that the appearance comes back as it was saved, and that `getAppearance` rejects with NOT_FOUND when none is stored;
- the order of a stream, a stream's error after the results before it, and cancellation, by the signal part way through a stream or by leaving the loop early;
- that every failed call rejects with the gateway's error `Response`;
- what the ports add: `DagboardRepository.get` cleans the dagboard (`cleanDagboard`), `RuntimeCatalog.list` copies only `RuntimeDescriptor`'s fields from the details, and survives their failure, and `Assistant.ask` asks again with the history, as roles and text only, when AskQuestion fails with `THREAD_NOT_FOUND` in `mq.ai_chat`, and only then.

`describeBackendContract` runs every suite but the single-user ones, which a single-user backend runs on their own:
- `bundlesContract(connect)` checks that the bundle crosses as bytes both ways;
- `widgetsContract(connect)` checks the listing, a package that failed its check with its problem, the file crossing as bytes with where it came from, Remove's name, and the rejections;
- `snapshotsContract(connect)` checks GetObject's request, the snapshot it gives, and NOT_FOUND as null, and the same of the picture, with PutObject's;
- `assistantKeyContract(connect)` checks the status, what `set` changes and refuses, that the key, vendor and model travel only in the metadata of AskQuestion and SuggestFunctionCode, the resend included, and Convert and Review, where the backend has `codeImport` and `codeReview`, and in no body, and that `clear()` stops them. Each test's connection must start with no key;
- `codeImportContract(connect)` checks that the files cross as bytes, the operations in their order, the result, the answer alone, a stream's error after the operations before it, a stream with no result, and cancellation part way and before the call;
- `codeReviewContract(connect)` checks that a scan sends the files, and the modules when given, with no key, that a review sends its request, the results and failures of both, and a review's cancellation;
- `storageContract(connect)` connects with a `FakeStorageManager` as the window's, or none, and checks the status and its sizes, the location from one `singleuser.Storage/Status` call per `status()`, which rejects when that call fails, a folder's status without its handle, `persist()` and its answers with no backend call, and a StorageManager that is missing, has no `persist` or fails.

```ts
import { describeBackendContract } from '@microquant/api-core/contract';

describeBackendContract('my backend', (gateway) => ({ backend: connectMyBackendTo(gateway), close: () => {} }));
```

`FakeGateway` is a `Handler` of `@microquant/contracts/rpc`, so a postMessage backend serves it on a MessageChannel. backend-worker passes the suites, and so does backend-http, with a fake `fetch` that hands each request to the fake (`backend-http/contract.test.ts` in studio).

## Run

From the repo root: `npm test --workspace @microquant/api-core`, or the whole workspace with `npm ci && npm run typecheck && npm run lint && npm test`.
