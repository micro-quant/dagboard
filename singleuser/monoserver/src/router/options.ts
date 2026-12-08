// The router's options: the runtime hosts, the store, the libraries and the sources it serves
// the workspace over, and what the assistant, the conversion and the checks of code from outside
// run with.

import type { Fetch } from '@microquant/contracts/npm-registry';
import type { EnvironmentVariable } from '@microquant/contracts/shared/runtime';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import type { PythonEnvironment } from '@microquant/pyodide-host/environment';
import type { AiCallLog, ChatStorage, EngineFactory, ThreadStore } from '../assistant/index.ts';
import type { GitHostsOptions, LibraryReleases } from '../bundles/index.ts';
import type { CodeAnalyser } from '../code-import/index.ts';
import type { CodeScanner } from '../code-review/index.ts';
import type { FunctionExecutor } from '../engine/index.ts';
import type { EnvironmentReleases } from '../environments/workspace.ts';
import type { RuntimeHosts } from '../hosts/index.ts';
import type { LibraryBricks } from '../registry/index.ts';
import type { RuntimeCatalogue } from '../runtimes.ts';
import type { DefaultSourcesDescriptions, LibraryCode, ListedDefaultSource, SourceDriver } from '../sources/index.ts';
import type { FolderDriverOptions, ObjectStore } from '../store/index.ts';

export interface RouterOptions {
  /**
   * The runtime hosts, each under the name of the runtime it runs, such as `_root.lib/pyodide`.
   * They run the bricks and read temporary bricks' metadata. Default: none, so every brick fails,
   * naming its runtime. The worker entry gives it the pool of Pyodide hosts (worker.ts).
   */
  hosts?: RuntimeHosts;
  /**
   * Reads the environment variables the workspace's own bricks get as each runs, such as those the
   * user keeps in this browser, apart from the workspace. Plain values only. A sandbox's bricks
   * and an untrusted source's get none. Default: none.
   */
  env?: () => Promise<readonly EnvironmentVariable[]>;
  /** Runs the DAG's bricks, for tests whose bricks the registry doesn't have. Default: the registry's bricks on the hosts. */
  executor?: FunctionExecutor;
  /** How many bricks a DAG runs at once. Default: as many as the hosts run, and at least 1. */
  parallelization?: number;
  /** Whether slot types are checked optimistically, as dagger does by default. Default: true. */
  optimistic?: boolean;
  /** The runtime catalogue's runtimes. Default: Pyodide's Python. */
  runtimes?: RuntimeCatalogue;
  /**
   * The default library's releases, from which a dagboard built with an older library than the
   * app's, the default sources' release tag, says which of its bricks changed. Default: those the
   * app ships (bundles/library-releases.json).
   */
  libraryReleases?: LibraryReleases;
  /** The object store. Default: the `microquant` database in the global indexedDB, opened at the first call. */
  store?: ObjectStore;
  /**
   * Without `store`, keeps the default store on a folder's driver with these options, so the
   * Storage methods can keep the workspace in a folder the user chooses too, in the
   * repo layout, with the bundles' lock and bricks' metadata, and in a folder in its cloud
   * drives. The worker entry gives it where the browser has the File System Access API's
   * permissions, or the app offers cloud drives (worker.ts). Default: none, IndexedDB's driver alone.
   */
  folder?: FolderDriverOptions;
  /** The libraries' bricks, from the files the app's build writes (loadLibrary). Default: none. The worker entry reads them from the Pyodide host's assets (worker.ts). */
  library?: LibraryBricks;
  /** What the message of a library brick that isn't there ends with: how to get a newer library. Default: nothing. */
  missingBrickHint?: string;
  /** Makes the assistant's engine for each call that carries a key. Default: vendorEngines(), each vendor's API on the global fetch. */
  engines?: EngineFactory;
  /** The log of AI calls, which records each model call that the engines make. Default: a new one, for the workspace's router, which its drafts share. */
  aiCalls?: AiCallLog;
  /** The assistant's threads. Default: new ones, in memory. */
  threads?: ThreadStore;
  /**
   * Where the workspace's router keeps the assistant's chats, which it saves as they change, and
   * lists, opens and deletes for the app (chats.ts). Default: the origin's IndexedDB where there's
   * one, else memory. A draft's router and a sandbox's keep none.
   */
  chatStorage?: ChatStorage;
  /** Reads code to import without running it, for the conversion: the worker entry gives it the pool of Pyodide hosts. Default: none, so a conversion can't read its files. */
  analyser?: CodeAnalyser;
  /** Scans code from outside the workspace without running it: the worker entry gives it the pool of Pyodide hosts. Default: none, so Scan is UNAVAILABLE. */
  scanner?: CodeScanner;
  /**
   * How the sources the user adds from a repo on GitHub or GitLab are read, the workspace
   * is pushed to the repo it's shared in, and the GitHub repos the user converts the code
   * of are read. Default: the global fetch, on the hosts' own APIs.
   */
  git?: GitHostsOptions;
  /** How widget packages are downloaded from the sources the user adds. Default: the global fetch. */
  packageFetch?: Fetch;
  /** The trusted root widget packages' provenance is verified against. Default: Sigstore's public-good instance's. */
  packageTrustedRoot?: TrustedRoot;
  /**
   * The drivers of the kinds of source of bricks and dagboards the user may add beside the
   * workspace, beside the folder kind's where `folder` is given, and the cloud's
   * where it gives the drives. Default: none, so the workspace is the only source.
   */
  sourceDrivers?: readonly SourceDriver[];
  /**
   * The app's default sources, which a new workspace starts with, as git sources at the release tags
   * they name, read through the `git` driver of `sourceDrivers`, from the listings of their trees
   * where they give them. Default: none, so a workspace has no library but those `library` lists.
   */
  defaultSources?: readonly ListedDefaultSource[];
  /**
   * The library code the workspace's router keeps up to date with its default sources, which
   * `library` lists, and how it describes their bricks: the worker entry's. Default: none, so the
   * default sources' libraries have no bricks.
   */
  defaultLibraries?: { code: LibraryCode; describe: DefaultSourcesDescriptions };
  /**
   * The runtime hosts of a new sandbox, which a bundle from outside opens in, or of a cloud
   * source someone else made, and how to close them, as the sandbox or source closes. The worker entry gives each sandbox a pool of Pyodide hosts
   * of its own. Default: `hosts`, which the sandboxes then share with the workspace, for tests.
   */
  sandboxHosts?: () => SandboxHosts;
  /**
   * The managed Python environment of the runtime's assets, whose allow-list a source's library
   * may declare packages from, or undefined where they have none. Default: none, so no
   * source is refused for its declaration.
   */
  environment?: () => Promise<PythonEnvironment | undefined>;
  /**
   * The releases of the managed Python environment the app has, and the runtime hosts that run
   * them, so the workspace runs the release its lock pins, and Sources offers the update to a newer
   * one. The worker entry gives it the releases the app ships (worker.ts). Default: none, so
   * the workspace runs the hosts' own, and its lock pins none.
   */
  environments?: EnvironmentReleases;
}

/** A sandbox's runtime hosts. */
export interface SandboxHosts {
  hosts: RuntimeHosts;
  close(): void;
}
