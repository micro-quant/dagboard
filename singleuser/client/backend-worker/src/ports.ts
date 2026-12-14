// The api-core ports over the monoserver, each calling the gateway methods studio's backend-http
// calls, with the same bodies. The one
// exception is the appearance, which studio keeps inside the org's settings: the monoserver stores
// only the shared messages, so it is an mq.settings.Appearance here. A sandbox's ports call the
// same methods, with the sandbox's id in their metadata.

import {
  cleanDagboard, Code, errorInfoOfRejection, statusOfRejection, type AiCall, type AiCalls, type ChatThreadJson, type SavedChats, type AllowedPublishers, type AskQuestionResponseJson, type Assistant, type AssistantCredits,
  type Bundles,
  type CodeImport, type CodeImportEstimate, type CodeImportOperation, type CodeImportResult, type CodeReview, type DagboardRepository, type DagCompute, type FunctionCatalog,
  type GitHost, type RuntimeCatalog, type RuntimeDescriptor,
  type PackageSources, type RuntimeEnvironmentId, type Sandbox, type SearchMetadataJson, type SettingsRepository, type Snapshots, type Widgets,
} from '@microquant/api-core';
import {
  CLOSE_SANDBOX, DAGBOARD_SOURCE, EXPORT_BUNDLE, IMPORT_BUNDLE, LIST_SOURCES, OPEN_SANDBOX, PREVIEW_BUNDLE, PUSH_REPO, SANDBOX_METADATA, TRUST_DAGBOARD,
  UPDATE_SOURCE,
  type OpenedSandbox,
} from '@microquant/contracts/bundles';
import { CONVERT_CODE, ESTIMATE_CONVERSION, type ConversionEstimate, type ConvertCodeEvent, type ImportFile } from '@microquant/contracts/code-import';
import { REVIEW_FILES, SCAN_FILES } from '@microquant/contracts/code-review';
import { AI_CALLS_LIST, CHATS_DELETE, CHATS_LIST, CHATS_OPEN, type SavedChat } from '@microquant/contracts/assistant';
import { RUN_OPERATION, type ImportBuilt, type RunOperationResult } from '@microquant/contracts/operations';
import type { RpcStatus } from '@microquant/contracts/rpc';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type {
  RuntimeEnvironmentDetailsJson, RuntimeEnvironmentDetailsListJson, RuntimeEnvironmentIdsJson,
} from '@microquant/contracts/shared/cluster_interface_subset';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { FunctionInfoJson } from '@microquant/contracts/shared/faasd';
import type { ObjectsMetadataJson } from '@microquant/contracts/shared/object_store_subset';
import type { AppearanceJson, UserSettingsJson } from '@microquant/contracts/shared/settings';
import {
  ADD_ALLOWED_PUBLISHER, ADD_PACKAGE_SOURCE, CHECK_FROM_SOURCE, INSTALL_FROM_SOURCE, LIST_ALLOWED_PUBLISHERS, LIST_PACKAGE_SOURCES, LIST_WIDGETS,
  REMOVE_ALLOWED_PUBLISHER, REMOVE_PACKAGE_SOURCE, REMOVE_WIDGET, type ListAllowedPublishersResponse, type ListPackageSourcesResponse,
  type ListWidgetsResponse,
} from '@microquant/contracts/widget-packages';
import { nothing, type Gateway } from './gateway.ts';

const DAG_SERVICE = 'mq.dag.DagService';
const FUNCTION_SERVICE = 'mq.faasd.FunctionService';
const OBJECT_STORE = 'mq.object_store.SimpleObjectStore';
const AI_CHAT = 'mq.ai_chat.AiChatService';
const CLUSTER_INTERFACE = 'mq.cluster_interface.ClusterInterfaceService';

const DAGBOARD = 'mq.dagboard.Dagboard';
// A dagboard's snapshot, which the workspace keeps under the dagboard's id
const SNAPSHOT = 'mq.dag.DagResults';
// A dagboard's picture, which the workspace keeps under preview/<the dagboard's id>, as the
// monoserver's store does (store/service.ts)
const PREVIEW = 'google.protobuf.Struct';
const previewId = (id: string) => `preview/${id}`;
const USER_SETTINGS = 'mq.settings.UserSettings';
const APPEARANCE = 'mq.settings.Appearance';
// Where studio keeps settings objects: under this id, and the org's appearance in this bucket
const SETTINGS_ID = 'studio.settings';
const APPEARANCE_BUCKET = '_OrgSettings';

export function workerDagCompute(gateway: Gateway): DagCompute {
  return {
    compute: (req) => gateway.call(`${DAG_SERVICE}/Compute`, req),
    computeStream: (req, signal) => gateway.stream(`${DAG_SERVICE}/ComputeAsync`, req, { signal }),
    validate: (dag) => gateway.call(`${DAG_SERVICE}/Validate`, dag),
  };
}

export function workerFunctionCatalog(gateway: Gateway): FunctionCatalog {
  return {
    list: (org) => gateway.call(`${FUNCTION_SERVICE}/ListFunctions`, { org, query: '.*', queryIsRegex: true }),
    get: (functionId) => gateway.call<FunctionInfoJson | null>(`${FUNCTION_SERVICE}/GetFunction`, { functionId }).then((info) => info ?? null),
    // With disallowOverwrite, it refuses with ALREADY_EXISTS where the bucket has a brick with the name
    saveTemp: (functionId, code, runtimeEnvId, options) =>
      gateway.call(`${FUNCTION_SERVICE}/SaveTmpFunction`, {
        functionCode: { functionId, code, runtimeEnvId: runtimeId(runtimeEnvId) },
        ...(options?.disallowOverwrite && { disallowOverwrite: true }),
      }),
    deleteTemp: (functionId) => gateway.call(`${FUNCTION_SERVICE}/DeleteTmpFunction`, { functionId }).then(nothing),
    validateSyntax: (functionId, code) => gateway.call(`${FUNCTION_SERVICE}/ValidateSyntax`, { functionId, code }).then(nothing),
    run: (functionId, inputs, signal) =>
      gateway.call(`${FUNCTION_SERVICE}/Compute`, { functionId, inputs, withStdouterr: true }, { signal }),
    describeCode: ({ runtimeEnvId, functionId, code }) =>
      gateway.call(`${FUNCTION_SERVICE}/DescribeCode`, { runtimeEnvId: runtimeId(runtimeEnvId), functionId, code }),
    runCode: ({ runtimeEnvId, functionId, code }, inputs, signal) =>
      gateway.call(`${FUNCTION_SERVICE}/ComputeCode`, { runtimeEnvId: runtimeId(runtimeEnvId), functionId, code, inputs, withStdouterr: true }, { signal }),
  };
}

// The object store's methods on settings and dagboards, as studio's gateway makes them
function objects(gateway: Gateway) {
  const bucket = (objectType: string, org: string, name: string) => ({ name, objectType, org });
  // With disallowOverwrite, it refuses with ALREADY_EXISTS where the bucket has an object with the id
  const saved = (objectType: string, org: string, name: string, objectId: string, object: object, searchMetadata?: SearchMetadataJson, disallowOverwrite?: boolean) =>
    gateway.call<{ hash?: string }>(`${OBJECT_STORE}/PutObject`, {
      bucket: bucket(objectType, org, name), object: { '@type': objectType, ...object }, objectId, searchMetadata,
      ...(disallowOverwrite && { disallowOverwrite }),
    });
  return {
    get: <T>(objectType: string, org: string, name: string, objectId: string) =>
      gateway.call<{ object?: T; metadata?: { hash?: string; searchMetadata?: SearchMetadataJson } }>(`${OBJECT_STORE}/GetObject`, {
        objectRef: { bucket: bucket(objectType, org, name), ref: { objectId } },
      }),
    put: (objectType: string, org: string, name: string, objectId: string, object: object, searchMetadata?: SearchMetadataJson) =>
      saved(objectType, org, name, objectId, object, searchMetadata).then(nothing),
    // The object saved, with the metadata PutObject answers
    saved,
    delete: (objectType: string, org: string, name: string, objectId: string) =>
      gateway.call(`${OBJECT_STORE}/DeleteObject`, { bucket: bucket(objectType, org, name), ref: { objectId } }).then(nothing),
    list: (objectType: string, org: string, name: string, includePrivateBuckets: boolean) =>
      gateway.call<ObjectsMetadataJson>(`${OBJECT_STORE}/ListObjects`, { bucket: bucket(objectType, org, name), includePrivateBuckets }),
  };
}

export function workerDagboardRepository(gateway: Gateway): DagboardRepository {
  const store = objects(gateway);
  return {
    get: ({ org, bucket, id }) =>
      store.get<DagboardJson>(DAGBOARD, org, bucket, id).then(({ object, metadata }) => ({
        dagboard: object ? cleanDagboard(object) : null,
        searchMetadata: metadata?.searchMetadata,
        version: metadata?.hash,
      })),
    put: ({ org, bucket, id }, dagboard, searchMetadata, options) =>
      store
        .saved(DAGBOARD, org, bucket, id, dagboard, searchMetadata, options?.disallowOverwrite)
        .then(({ hash }) => ({ version: hash })),
    delete: ({ org, bucket, id }) => store.delete(DAGBOARD, org, bucket, id),
    listSummaries: (org) => store.list(DAGBOARD, org, '*', true).then(({ items }) => items ?? []),
  };
}

// The object, or null when there's none
async function found<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if ((await statusOfRejection(err))?.code === Code.NOT_FOUND) {
      return null;
    }
    throw err;
  }
}

export function workerSnapshots(gateway: Gateway): Snapshots {
  const store = objects(gateway);
  return {
    get: ({ org, bucket, id }) => found(async () => {
      const { object } = await store.get<DagResultsJson & { '@type'?: string }>(SNAPSHOT, org, bucket, id);
      if (object === undefined) {
        return null;
      }
      const snapshot = { ...object };
      delete snapshot['@type'];
      return snapshot;
    }),
    preview: ({ org, bucket, id }) => found(async () => (await store.get<{ svg?: string }>(PREVIEW, org, bucket, previewId(id))).object?.svg ?? null),
    keepPreview: ({ org, bucket, id }, svg) => store.put(PREVIEW, org, bucket, previewId(id), { svg }),
  };
}

export function workerSettingsRepository(gateway: Gateway): SettingsRepository {
  const store = objects(gateway);
  return {
    // None in a new workspace, which ui-core reads as the defaults
    getUserSettings: (org, bucket) =>
      found(async () => (await store.get<UserSettingsJson>(USER_SETTINGS, org, bucket, SETTINGS_ID)).object ?? null),
    saveUserSettings: (org, bucket, settings) => store.put(USER_SETTINGS, org, bucket, SETTINGS_ID, settings),
    getAppearance: (org) =>
      store.get<AppearanceJson>(APPEARANCE, org, APPEARANCE_BUCKET, SETTINGS_ID).then(({ object }) => object as AppearanceJson),
    saveAppearance: (org, appearance) => store.put(APPEARANCE, org, APPEARANCE_BUCKET, SETTINGS_ID, appearance),
    deleteAppearance: (org) => store.delete(APPEARANCE, org, APPEARANCE_BUCKET, SETTINGS_ID),
  };
}

/** The metadata of the keyed calls, read at each call: the user's AI key, or a subscriber's sign-in (managed-ai.ts). */
type KeyMetadata = (model?: string) => Promise<Record<string, string>>;

/** A subscriber's managed AI credits (managed-ai.ts): the ones charged, and the account's. */
interface CreditsAccess {
  credits(): Promise<AssistantCredits | null>;
  accountCredits(): Promise<AssistantCredits | null>;
}

/**
 * `keyMetadata` gives the metadata that carries the user's AI key, or else a subscriber's sign-in,
 * read at each call, and only AskQuestion and SuggestFunctionCode carry it. With `credits`, the
 * subscriber's managed AI credits, `ask` sends the model picked on the rate card.
 */
export function workerAssistant(gateway: Gateway, keyMetadata: KeyMetadata, credits?: CreditsAccess): Assistant {
  return {
    createThread: (initialMessage) => gateway.call(`${AI_CHAT}/CreateThread`, { initialMessage }),
    ask: async (threadId, question, org, history, model) => {
      // The gateway passes studio's Mq-Org header on as this metadata
      const metadata = { ...(await keyMetadata(model)), 'mq-org': org };
      const ask = (body: object) => gateway.call<AskQuestionResponseJson>(`${AI_CHAT}/AskQuestion`, { question, threadId, ...body }, { metadata });
      try {
        return await ask({});
      } catch (err) {
        if (history.length === 0 || !(await threadNotFound(err))) {
          throw err;
        }
        return ask({ history: history.map(({ role, content }) => ({ role, content })) });
      }
    },
    history: (threadId) => gateway.call(`${AI_CHAT}/GetChatHistory`, { threadId }),
    suggestCode: async (prompt, runtimeEnvId) =>
      gateway.call(`${FUNCTION_SERVICE}/SuggestFunctionCode`, { prompt, runtimeEnvId: runtimeId(runtimeEnvId) }, { metadata: await keyMetadata() }),
    // One subscriber, whose credits every question is charged to, whatever its org
    ...(credits !== undefined && { credits: () => credits.credits(), accountCredits: () => credits.accountCredits() }),
  };
}

/**
 * The list is ListRuntimeEnvironments', and ListRuntimeEnvironmentDetails adds each runtime's
 * language, version and dependencies where it has them, as in backend-http. Only the descriptor's
 * fields are copied: multi-user details also hold the runtime's variables and auth tokens.
 */
export function workerRuntimeCatalog(gateway: Gateway): RuntimeCatalog {
  return {
    list: async (org, bucket, name) => {
      const [{ ids = [] }, details] = await Promise.all([
        gateway.call<RuntimeEnvironmentIdsJson>(`${CLUSTER_INTERFACE}/ListRuntimeEnvironments`, { org, bucket, name }),
        gateway.call<RuntimeEnvironmentDetailsListJson>(`${CLUSTER_INTERFACE}/ListRuntimeEnvironmentDetails`, { org, bucket, name }).then(
          ({ items = [] }) => items,
          // The details only add to the list
          () => [],
        ),
      ]);
      const detailsById = new Map(details.map((d) => [runtimeKey(d.id ?? {}), d]));
      return ids.map((id) => descriptor(id, detailsById.get(runtimeKey(id))));
    },
  };
}

/**
 * The monoserver's own Bundles methods, with the bundle as bytes both ways, and PushRepo with the
 * token that `tokenMetadata` gives for the repo: its own, or its host's.
 */
export function workerBundles(gateway: Gateway, tokenMetadata: (host: GitHost, path: string) => Record<string, string>): Bundles {
  return {
    export: (dagboards) => gateway.call(EXPORT_BUNDLE, dagboards === undefined ? {} : { dagboards }),
    exportRepo: () => gateway.call(EXPORT_BUNDLE, { share: true }),
    preview: (bundle) => gateway.call(PREVIEW_BUNDLE, { bundle }),
    import: (bundle, conflicts, options = {}) => gateway.call(IMPORT_BUNDLE, { bundle, conflicts, ...options }),
    source: (dagboard) => gateway.call(DAGBOARD_SOURCE, { dagboard }),
    trust: (dagboard) => gateway.call(TRUST_DAGBOARD, { dagboard }),
    listSources: () => gateway.call(LIST_SOURCES, {}),
    update: (request) => gateway.call(UPDATE_SOURCE, request),
    openSandbox: async (bundle) => {
      const { sandbox } = await gateway.call<OpenedSandbox>(OPEN_SANDBOX, { bundle });
      return workerSandbox(gateway, sandbox);
    },
    pushRepo: (request) => gateway.call(PUSH_REPO, request, { metadata: tokenMetadata(request.repo.host, request.repo.path) }),
  };
}

// A sandbox's ports: the workspace's, on the sandbox's workspace
function workerSandbox(gateway: Gateway, sandbox: string): Sandbox {
  const inside = gateway.with({ [SANDBOX_METADATA]: sandbox });
  return {
    dagCompute: workerDagCompute(inside),
    functionCatalog: workerFunctionCatalog(inside),
    dagboardRepository: workerDagboardRepository(inside),
    snapshots: workerSnapshots(inside),
    widgets: workerWidgets(inside),
    close: () => gateway.call(CLOSE_SANDBOX, { sandbox }).then(nothing),
  };
}

/** The monoserver's own Widgets methods. */
export function workerWidgets(gateway: Gateway): Widgets {
  return {
    list: async () => (await gateway.call<ListWidgetsResponse>(LIST_WIDGETS, {})).widgets,
    remove: async (name) => {
      await gateway.call(REMOVE_WIDGET, { name });
    },
  };
}

/** The monoserver's sources of widget packages, the workspace's: a sandbox's widgets have none. */
export function workerPackageSources(gateway: Gateway): PackageSources {
  return {
    list: async () => (await gateway.call<ListPackageSourcesResponse>(LIST_PACKAGE_SOURCES, {})).sources,
    add: (kind, url) => gateway.call(ADD_PACKAGE_SOURCE, { kind, url }),
    remove: async (url) => {
      await gateway.call(REMOVE_PACKAGE_SOURCE, { url });
    },
    install: (source, name, version, sha256) =>
      gateway.call(INSTALL_FROM_SOURCE, { source, name, ...(version !== undefined && { version }), ...(sha256 !== undefined && { sha256 }) }),
    check: (source, name, version) => gateway.call(CHECK_FROM_SOURCE, { source, name, ...(version !== undefined && { version }) }),
  };
}

/** The publishers the workspace allows packages from, kept beside its sources. */
export function workerAllowedPublishers(gateway: Gateway): AllowedPublishers {
  return {
    list: async () => (await gateway.call<ListAllowedPublishersResponse>(LIST_ALLOWED_PUBLISHERS, {})).publishers,
    add: (channel, publisher) => gateway.call(ADD_ALLOWED_PUBLISHER, { channel, publisher }),
    remove: async (channel, publisher) => {
      await gateway.call(REMOVE_ALLOWED_PUBLISHER, { channel, publisher });
    },
  };
}

/**
 * The monoserver's conversion of code, or of a GitHub repo's project, a stream of the
 * operations it runs and then its result, with the key's metadata, read at the call, as
 * `assistant.ask` reads it, and its estimate of what a conversion may cost, with the same metadata.
 */
export function workerCodeImport(gateway: Gateway, keyMetadata: KeyMetadata): CodeImport {
  const convert = async (request: object, onOperation: (operation: CodeImportOperation) => void, signal?: AbortSignal): Promise<CodeImportResult> => {
    const events = gateway.stream<ConvertCodeEvent>(CONVERT_CODE, request, { metadata: await keyMetadata(), signal });
    for await (const event of events) {
      if (event.type === 'result') {
        const { answer, bundle, report, source, unfinished, spent } = event;
        return {
          answer, ...(bundle !== undefined && { bundle }), ...(report !== undefined && { report }),
          ...(source !== undefined && { source: { ...source, repo: `${source.repo.host}/${source.repo.path}` } }),
          ...(unfinished !== undefined && { unfinished }), ...(spent !== undefined && { spent }),
        };
      }
      const { agent, operation, target, error, spent } = event;
      onOperation({ agent, operation, target, ...(error !== undefined && { error }), ...(spent !== undefined && { spent }) });
    }
    const ended: RpcStatus = { code: Code.INTERNAL, message: 'The conversion ended without a result', details: [] };
    throw ended;
  };
  const estimate = async (request: object, signal?: AbortSignal): Promise<CodeImportEstimate> => {
    const { low, high } = (await gateway.call(ESTIMATE_CONVERSION, request, { metadata: await keyMetadata(), signal })) as ConversionEstimate;
    return { ...(low !== undefined && { low }), ...(high !== undefined && { high }) };
  };
  return { convert, convertRepo: convert, estimate };
}

// The scan takes no key. The review sends the key's metadata, as the assistant's keyed calls do.
export function workerCodeReview(gateway: Gateway, keyMetadata: KeyMetadata): CodeReview {
  return {
    scan: (files, modules, signal) => gateway.call(SCAN_FILES, { files, ...(modules !== undefined && { modules }) }, { signal }),
    review: async (request, signal) => gateway.call(REVIEW_FILES, request, { metadata: await keyMetadata(), signal }),
  };
}

/** The monoserver's log of AI calls, which takes no key. */
export function workerAiCalls(gateway: Gateway): AiCalls {
  return {
    list: async () => ((await gateway.call(AI_CALLS_LIST, {})) as { calls?: AiCall[] }).calls ?? [],
  };
}

/** The assistant's chats that the monoserver keeps in the browser, which take no key. */
export function workerSavedChats(gateway: Gateway): SavedChats {
  return {
    list: async () => ((await gateway.call(CHATS_LIST, {})) as { chats?: SavedChat[] }).chats ?? [],
    open: async (id) => ((await gateway.call(CHATS_OPEN, { id })) as { thread: ChatThreadJson }).thread,
    remove: async (id) => {
      await gateway.call(CHATS_DELETE, { id });
    },
  };
}

/** Runs one AI operation on the workspace, for the app in an AI client's frame. */
export interface OperationRunner {
  /**
   * Resolves with the operation's output for the model, whether it failed, and what it made.
   * `files` are the import's, for start_import, an operation that reads them (IMPORT_FILE_OPERATIONS)
   * or build_dagboard, `withhold` whether the import is a workbook's, whose rows an operation of
   * WITHHOLDING_OPERATIONS withholds from the model, and `built` what the import's build_dagboard
   * calls made, for the next. `variants` are the prototype variants the MCP endpoint turned on,
   * whose operations and arguments the monoserver runs only then (OPT_IN_VARIANTS).
   */
  run(
    name: string, args: Record<string, unknown>, options?: { files?: ImportFile[]; withhold?: boolean; built?: ImportBuilt; signal?: AbortSignal; variants?: readonly string[] },
  ): Promise<RunOperationResult>;
}

// The AI client runs the conversation, so the call takes no key
export function workerOperations(gateway: Gateway): OperationRunner {
  return {
    run: (name, args, { files, withhold, built, signal, variants } = {}) =>
      gateway.call(
        RUN_OPERATION,
        {
          name, arguments: args, ...(files !== undefined && { files }), ...(withhold !== undefined && { withhold }), ...(built !== undefined && { built }),
          ...(variants !== undefined && variants.length > 0 && { variants: [...variants] }),
        },
        { signal },
      ),
  };
}

// AiChatService doesn't know the thread, so the history can rebuild it
async function threadNotFound(err: unknown): Promise<boolean> {
  const info = await errorInfoOfRejection(err);
  return info?.domain === 'mq.ai_chat' && info.reason === 'THREAD_NOT_FOUND';
}

const runtimeId = ({ org, bucket, name }: RuntimeEnvironmentId): RuntimeEnvironmentId => ({ org, bucket, name });

const runtimeKey = ({ org, bucket, name }: RuntimeEnvironmentId): string => JSON.stringify([org, bucket, name]);

function descriptor(id: RuntimeEnvironmentId, details?: RuntimeEnvironmentDetailsJson): RuntimeDescriptor {
  if (!details) {
    return { id };
  }
  const { language, languageVersion, dependencies } = details;
  return { id, language, languageVersion, dependencies };
}
