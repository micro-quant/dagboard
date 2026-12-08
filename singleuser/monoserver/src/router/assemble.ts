// The router's assembly over the monoserver's services: the workspace's, a draft's of the
// workspace, whose writes stay in the draft, and a sandbox's, which holds a bundle from outside
// alone. Each builds the others' routers as it needs them, so they're kept together.

import { create, type JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { FunctionMetadataSchema, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { AiCallLog, AssistantService, Chats, IndexedDBChatStorage, MemoryChatStorage, OperationService, ThreadStore, vendorEngines } from '../assistant/index.ts';
import {
  BundleService, LIBRARY_RELEASES, libraryVersion, pinnedLibraryVersion, SourceReader, WorkspaceBundles, type LibraryReleases,
} from '../bundles/index.ts';
import { CodeImportService } from '../code-import/index.ts';
import { CodeReviewService } from '../code-review/index.ts';
import { DagService } from '../engine/index.ts';
import { WorkspaceEnvironment } from '../environments/workspace.ts';
import { BrickExecutor, type RuntimeHosts } from '../hosts/index.ts';
import { fromGatewayJson, toGatewayJson } from '../protojson.ts';
import { FunctionRegistry, FunctionRegistryService, libraryBricksOf, type LibraryBricks } from '../registry/index.ts';
import { RuntimeCatalogue, WEBR_R } from '../runtimes.ts';
import { Sandboxes, type Sandbox } from '../sandboxes.ts';
import {
  cloudSources, DefaultSources, driveSourceOf, folderSourceOf, folderSources, GitSources, forgetSyncedSource, keepSyncedChoice, LibraryUpdates, openSyncedSource, readRecords, Sources, SourcesService, syncedChoice,
  type SyncedSourceOptions,
} from '../sources/index.ts';
import {
  EmptyDriver, FolderDriver, ObjectStore, ObjectStoreService, OverlayDriver, StorageService, type DataFile, type RepoServices,
} from '../store/index.ts';
import { InstalledWidgets, PackageSources, WidgetService } from '../widgets/index.ts';
import type { RouterOptions } from './options.ts';
import { Router, type Services } from './port-router.ts';
import { messageOf } from '../errors.ts';

/** A draft of the workspace, whose writes stay in the draft. */
export interface Draft {
  /** The router over the draft: it serves what the workspace's router serves, on the workspace with the draft's writes. */
  readonly router: Router;
  /**
   * A dagboard of the draft as a bundle, with the temporary bricks it uses and its snapshot, as
   * Bundles' export gives it. A dagboard that isn't there is NOT_FOUND.
   */
  export(dagboardId: string): Promise<Uint8Array>;
  /** Puts data files in the draft, replacing any at their paths, such as a workbook's tables for its bricks to read. */
  writeData(files: DataFile[]): Promise<void>;
  /** Drops the draft and what it holds. The workspace's store stays open. */
  close(): void;
}

/**
 * A draft of the workspace that `store` keeps: a router over the store's draft, with the
 * workspace's hosts, library and runtimes, as `options` gives them to its router. Bricks saved in
 * it run, and dagboards compute, as the workspace's do, since its registry reads them from the
 * draft, and nothing reaches the workspace until its export is imported there.
 */
export function createDraft(store: ObjectStore, options: Omit<RouterOptions, 'store'> = {}): Draft {
  const draft = store.draft();
  const { router, bundles, sources } = assemble({ ...options, store: draft }, { sandboxes: false });
  return {
    router,
    export: (dagboardId) => bundles.export([dagboardId]),
    writeData: (files) => draft.write({ data: files }),
    close: () => {
      sources.close();
      draft.close();
    },
  };
}

/**
 * A sandbox that holds `bundle` alone: a router over a workspace of its own, in memory,
 * with the library, runtimes and engine of `options`, and the hosts `sandboxHosts` gives it. The
 * bundle is imported into it, as the user's own backups are, and it rejects as that import does.
 */
async function openSandbox(bundle: Uint8Array, options: RouterOptions): Promise<Sandbox> {
  const { hosts: shared = new Map(), executor, parallelization, optimistic, runtimes, library, missingBrickHint, sandboxHosts } = options;
  const { hosts, close } = sandboxHosts?.() ?? { hosts: shared, close: () => {} };
  const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
  // The sandbox names the default sources' libraries' bricks as the workspace does, without the default sources
  const { router, bundles, sources } = assemble(
    { hosts, executor, parallelization, optimistic, runtimes, library, missingBrickHint, store },
    { sandboxes: false, shortLibraries: shortLibrariesOf(options.defaultSources) },
  );
  const sandbox: Sandbox = {
    router,
    close: () => {
      sources.close();
      store.close();
      close();
    },
  };
  try {
    await bundles.import(bundle, 'replace');
  } catch (err) {
    sandbox.close();
    throw err;
  }
  return sandbox;
}

// The libraries the default sources hold, whose bricks the app names `<library>/<module.path>`
const shortLibrariesOf = (pins: readonly DefaultSourcePin[] = []): string[] => [...new Set(pins.flatMap(({ libraries }) => libraries))].sort();

// The library code the default sources keep up to date, and how it describes their bricks
type DefaultLibraries = NonNullable<RouterOptions['defaultLibraries']>;

// Calls the router's own methods
type Gateway = Pick<Router, 'unary'>;

// What the steps of assemble() share: the router's options, with the hosts, runtimes and library
// releases they default to, the store the router serves, the workspace's folder's driver where
// the router keeps the workspace in one, the synced sources' options, and the libraries named short
interface Assembly {
  options: RouterOptions;
  hosts: RuntimeHosts;
  runtimes: RuntimeCatalogue;
  libraryReleases: LibraryReleases;
  store: ObjectStore;
  folder: FolderDriver | undefined;
  synced: SyncedSourceOptions;
  shortLibraries: string[];
}

// The router over the services, the workspace's bundles, which a draft exports, and its sources,
// which a draft and a sandbox close with it. A draft's router and a sandbox's open no sandbox.
// The app names the bricks of `shortLibraries`, by default the default sources' libraries,
// `<library>/<module.path>`, in the catalogue, the dagboards it reads and the AI's refs.
export function assemble(
  given: RouterOptions, { sandboxes = true, shortLibraries = shortLibrariesOf(given.defaultSources) }: { sandboxes?: boolean; shortLibraries?: string[] } = {},
): { router: Router; bundles: WorkspaceBundles; sources: Sources } {
  // The workspace's router keeps the log of AI calls, which its drafts' conversions add to
  const logged: RouterOptions = given.aiCalls === undefined && sandboxes ? { ...given, aiCalls: new AiCallLog() } : given;
  // The workspace's router keeps the assistant's chats in the browser, as each thread is saved
  const chats = sandboxes ? savedChats(logged) : undefined;
  const options: RouterOptions = chats === undefined ? logged : { ...logged, threads: chats.threads };
  const {
    hosts = new Map(), runtimes = new RuntimeCatalogue(), store: givenStore, folder: folderOptions, library, missingBrickHint, git, libraryReleases = LIBRARY_RELEASES,
    defaultLibraries,
  } = options;
  // The folder's lock, bricks' metadata and pinned commits' git objects are the bundles', which it
  // asks for once it syncs, as a source's folder does. The workspace's folder's lock moves its
  // environment release too, and a source's doesn't.
  const repo = repoServices(() => bundles);
  const folder: FolderDriver | undefined = givenStore === undefined && folderOptions !== undefined
    ? new FolderDriver({ repo: { ...repo, keepEnvironment: (release) => void workspace?.keep(release) }, ...folderOptions })
    : undefined;
  const store: ObjectStore = givenStore ?? new ObjectStore(folder && { driver: folder });
  const workspace = sandboxes ? workspaceEnvironment(options, runtimes, store, () => sources) : undefined;
  // The sources beside the workspace, whose bricks the registry reads, and whose dagboards the object store's methods do
  const { indexedDB, registry: types, author, now, timers, onError } = folderOptions ?? {};
  const synced: SyncedSourceOptions = { repo, indexedDB, registry: types, author, now, timers, onError };
  const assembly: Assembly = { options, hosts, runtimes, libraryReleases, store, folder, synced, shortLibraries };
  // Only the workspace's own router keeps the library code up to date with the default sources, not a draft's
  const code = sandboxes ? defaultLibraries : undefined;
  const defaults = defaultSourcesOf(assembly, code);
  const sources: Sources = sourcesOf(assembly, defaults, workspace, () => bundles);
  settleLibraryCode(code, defaults, sources);
  // The registry has the executor read temporary bricks, and the executor reads bricks from the registry
  const registry: FunctionRegistry = new FunctionRegistry({
    store, library, missingBrickHint, sources, shortLibraries, extractor: { extractMetadata: (runtime, req) => bricks.extractMetadata(runtime, req) },
    ...(defaults !== undefined && {
      libraryProblem: (name: string) => defaults.problemOf(name), leftOut: (name: string, path: string) => defaults.leftOutOf(name, path),
    }),
  });
  // Bricks read the data files of this store, a draft's in a draft
  const bricks: BrickExecutor = new BrickExecutor({ hosts, registry, data: store, ...(options.env !== undefined && { env: options.env }) });
  const bundles: WorkspaceBundles = new WorkspaceBundles({
    store, registry, runtimes, git, pinnedLibrary: (repo, commit) => sources.pinnedLibrary(repo, commit), ...(workspace !== undefined && { environment: workspace }),
  });
  const gateway = { unary: (method: string, body: unknown, context: CallContext) => router.unary(method, body, context) };
  const router: Router = new Router(services(assembly, { sources, registry, bricks, bundles, gateway, workspace, sandboxes, chats: chats?.chats }));
  return { router, bundles, sources };
}

// The services the folder's driver asks the workspace's bundles for, which `bundles` gives once
// the router is assembled
function repoServices(bundles: () => WorkspaceBundles): RepoServices {
  return {
    appLibraries: () => bundles().appLibraries(), lock: (d, f, o) => bundles().lock(d, f, o), pinnedCommits: (d, o) => bundles().pinnedCommits(d, o),
    readMetadata: (code) => bundles().readMetadata(code),
    pinned: { keep: (pins, pack) => bundles().keepPinned(pins, pack), pack: (commits) => bundles().pack(commits) },
  };
}

// The workspace's release, which its own router keeps, where `options` gives the releases: a
// check recomputes the dagboards in a draft with hosts of the release's own, where its git sources
// and the commits its dagboards pin open in hosts on that release too, not in the workspace's
// sandboxes'. It reads the libraries that require a release from `sources`
function workspaceEnvironment(
  options: RouterOptions, runtimes: RuntimeCatalogue, store: ObjectStore, sources: () => Sources,
): WorkspaceEnvironment | undefined {
  const { environments, sourceDrivers } = options;
  return environments !== undefined
    ? new WorkspaceEnvironment({
      store, releases: environments, libraries: () => sources().requiringLibraries(),
      draft: ({ hosts, sandboxHosts: own }) => createDraft(store, {
        ...options, hosts, sandboxHosts: own, sourceDrivers: sourceDrivers?.map((driver) => driver.onHosts?.(own) ?? driver),
        runtimes, threads: undefined, environments: undefined,
      }),
    })
    : undefined;
}

// The default sources, read as git sources are, where the options give both, with the library
// code they keep up to date, `code`, where there's one
function defaultSourcesOf({ options, store }: Assembly, code: DefaultLibraries | undefined): DefaultSources | undefined {
  const { defaultSources, sourceDrivers, library } = options;
  const gitSources = sourceDrivers?.find((driver): driver is GitSources => driver instanceof GitSources);
  return defaultSources !== undefined && defaultSources.length > 0 && gitSources !== undefined
    ? new DefaultSources({
      pins: defaultSources, git: gitSources, store, library, ...(code !== undefined && { code }),
      onError: (pin, err) => console.error(`The app has no Logic Bricks of ${pin.libraries.join(', ')}: ${messageOf(err)}`),
    })
    : undefined;
}

// The sources beside the workspace: the options' source drivers, the folders on the device and
// the cloud drives' folders where the workspace can be kept in them, and the default sources.
// They read the app's libraries from `bundles`
function sourcesOf(
  { options, hosts, runtimes, libraryReleases, store, folder, synced, shortLibraries }: Assembly, defaults: DefaultSources | undefined,
  workspace: WorkspaceEnvironment | undefined, bundles: () => WorkspaceBundles,
): Sources {
  const { folder: folderOptions, library, sourceDrivers, sandboxHosts, environment, defaultSources } = options;
  const { drives } = folderOptions ?? {};
  return new Sources({
    browser: store, libraries: () => bundles().appLibraries(), browserLibrary: () => bundles().library(), shortLibraries,
    ...(defaults !== undefined && { defaults }),
    // The default sources' release tag, or, without them, the library the runtimes hold
    appLibrary: () => pinnedLibraryVersion(defaultSources ?? [])
      ?? libraryVersion(runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' })), libraryReleases),
    libraryReleases,
    ...(environment !== undefined && { environment }),
    // The release the workspace runs on, which a source's is compared with, and the app's runtimes
    ...(workspace !== undefined && { workspaceRelease: () => workspace.locked() }),
    runtimes: () => runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' })),
    drivers: [
      ...(sourceDrivers ?? []),
      ...(folderOptions !== undefined
        ? [folderSources({
          synced: {
            keep: (handle) => keepSyncedChoice({ handle }, synced), open: (record) => openSyncedSource(record, synced), choice: (record) => syncedChoice(record, synced),
            forget: (record) => forgetSyncedSource(record, synced),
          },
          libraries: () => bundles().appLibraries(), workspaceFolder: async () => folder?.chosen(),
        })]
        : []),
      ...(drives !== undefined
        ? [cloudSources({
          drives, ...synced, bundled: { hosts: sandboxHosts ?? (() => ({ hosts, close: () => {} })), library, runtimes }, workspaceDrive: async () => folder?.chosenDrive(),
        })]
        : []),
    ],
  });
}

// The default sources' library code is first made as the workspace's records are first read, which
// the code's ready waits for, as the worker's router does
function settleLibraryCode(code: DefaultLibraries | undefined, defaults: DefaultSources | undefined, sources: Sources): void {
  if (code !== undefined) {
    if (defaults === undefined) {
      code.code.settle();
    } else {
      void sources.namespaces().catch(() => code.code.settle());
    }
  }
}

// A git library's update across the workspace reads its bricks' metadata from the registry, and
// computes the dagboards as the workspace's own router does, through `gateway`
function libraryUpdatesOf(store: ObjectStore, registry: FunctionRegistry, gateway: Gateway, sources: Sources): LibraryUpdates {
  return new LibraryUpdates({
    store,
    metadata: async (functionId) => {
      try {
        const { metadata } = (await registry.brick(functionId)).info;
        return metadata === undefined ? undefined : (toGatewayJson(FunctionMetadataSchema, metadata) as FunctionMetadataJson);
      } catch (err) {
        if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
          return undefined;
        }
        throw err;
      }
    },
    compute: async (dag, outputFixtures, signal) =>
      fromGatewayJson(DagResultsSchema, (await gateway.unary('mq.dag.DagService/Compute', { dag, outputFixtures }, { metadata: {}, signal })) as JsonObject),
    prune: () => sources.prunePinned(),
  });
}

// The assistant's threads, saved as chats in the browser as each changes: in the origin's
// IndexedDB, or in memory where there's none, as in Node
function savedChats({ threads = new ThreadStore(), chatStorage }: RouterOptions): { threads: ThreadStore; chats: Chats } {
  const storage = chatStorage ?? (globalThis.indexedDB === undefined ? new MemoryChatStorage() : new IndexedDBChatStorage());
  const chats = new Chats({ storage, threads });
  threads.onSave((state) => void chats.save(state));
  return { threads, chats };
}

// What the router serves, over the assembly's store and the sources, registry, bricks and bundles
// assembled on it. `gateway` calls the router's own methods. A draft's router and a sandbox's open
// no sandbox, and update no library across the workspace, nor align one as a dagboard is saved or copied
function services(
  { options, runtimes, store, folder, synced }: Assembly,
  { sources, registry, bricks, bundles, gateway, workspace, sandboxes, chats }: {
    sources: Sources; registry: FunctionRegistry; bricks: BrickExecutor; bundles: WorkspaceBundles; gateway: Gateway; workspace: WorkspaceEnvironment | undefined;
    sandboxes: boolean; chats: Chats | undefined;
  },
): Services {
  const {
    executor, parallelization, optimistic, folder: folderOptions, library, engines: given, threads, analyser, scanner, git, packageFetch, packageTrustedRoot, aiCalls,
  } = options;
  // Each model call is recorded in the log of AI calls, where there's one
  const engines = aiCalls === undefined ? given : aiCalls.recording(given ?? vendorEngines());
  const libraries = sandboxes ? libraryUpdatesOf(store, registry, gateway, sources) : undefined;
  return {
    dag: new DagService({ executor: executor ?? bricks, parallelization: parallelization ?? bricks.workerLimit, optimistic }),
    runtimes,
    objects: new ObjectStoreService(store, sources, libraries && ((id, object) => libraries.alignOnSave(id, object)), libraries && (() => libraries.recordLock())),
    functions: new FunctionRegistryService(registry),
    bricks,
    bundles: new BundleService(bundles, new SourceReader({ git, drives: folderOptions?.drives })),
    storage: new StorageService(store, folder, folderOptions?.drives, folderOptions?.repos, {
      folder: async (handle) => (await folderSourceOf(handle, await readRecords(store), (record) => syncedChoice(record, synced)))?.title,
      drive: async (drive) => driveSourceOf(drive, await readRecords(store))?.title,
      share: (bucket, dagboard) => sources.share(bucket, dagboard),
      onChange: (listener) => sources.onChange(listener),
    }, () => bundles.appLibraries()),
    widgets: new WidgetService(new InstalledWidgets({ store }), new PackageSources({ store, fetch: packageFetch, trustedRoot: packageTrustedRoot })),
    // The assistant's operations call the router's own methods
    assistant: new AssistantService({ gateway, engines, threads, sources: () => sources.refNamespaces() }),
    // One operation, for the app in an AI client's frame, on the same methods, with the
    // analyser for the files of an import there, whose data files it keeps in the store
    operations: new OperationService(gateway, analyser, (files) => store.write({ data: files }), () => sources.refNamespaces()),
    // Each conversion works in a draft of this store, with these hosts, library and runtimes
    codeImport: new CodeImportService({ draft: () => createDraft(store, { ...options, runtimes, threads: undefined, chatStorage: undefined }), engines, analyser, gitHosts: git }),
    // A file from outside may import the app's Python libraries, which no runtime's lock holds
    codeReview: new CodeReviewService({ scanner, engines, libraries: () => pythonPackagesOf(library) }),
    sources: new SourcesService(sources, workspace, libraries),
    ...(aiCalls !== undefined && { aiCalls }),
    ...(chats !== undefined && { chats }),
    ...(sandboxes && { sandboxes: new Sandboxes((bundle) => openSandbox(bundle, { ...options, runtimes, threads: undefined, chatStorage: undefined })) }),
    ...(workspace !== undefined && { ready: workspace.start() }),
  };
}

// The packages of `library`'s Python bricks, those that run in no other language's runtime, by name
function pythonPackagesOf(library: LibraryBricks | undefined): string[] {
  return [...new Set(libraryBricksOf(library).filter(({ info }) => info.metadata?.runtimeEnvId?.name !== WEBR_R.id!.name).map(({ package: pkg }) => pkg))].sort();
}
