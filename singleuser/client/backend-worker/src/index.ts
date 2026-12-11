// The single-user app's backend: the api-core ports over postMessage to the monoserver, which runs
// in a Web Worker and answers the gateway methods backend-http calls, in the gateway's JSON. Streams
// arrive as async iterators, and an AbortSignal cancels a call in the monoserver too.
//
// The window also starts the runtime workers the monoserver runs bricks in, and asks the browser to
// keep the workspace. Where it has a folder picker, it picks the folder the workspace is kept in too
// and allows it again, the folder of a source from outside, and those of the sources side by side,
// which only a window can.
//
// The widgets port has the sources packages may be downloaded from, and the publishers they may come
// from, only where the app asks for them.
//
// The window keeps the user's AI key and git host tokens, and, where the app offers it, the user's
// one-click sign-in to each git host (host-tokens.ts).
//
// Where the app offers cloud drives, the window keeps the user's sign-in to each, and gives the
// monoserver its access token (drive-sign-in.ts), and opens a drive's own picker, for a source in a
// folder there.
//
// Where the app offers sign-in, a subscriber with no key of their own asks on their managed AI
// credits, and the assistant port reads them (managed-ai.ts). The workspace can be kept in the
// subscriber's dagboard.ai account too, which the window gives the monoserver the subscriber's ID
// token for (account-drive.ts).

import type {
  AiCalls, AssistantKey, SavedChats, Backend, Bundles, CodeImport, CodeReview, HostTokens, Snapshots, Sources, Widgets, WorkspaceSources, WorkspaceStorage,
} from '@microquant/api-core';
import { AI_LANGUAGE_METADATA } from '@microquant/contracts/assistant';
import { Client, Code, CONNECT, type ClientMessage, type Endpoint, type ServerMessage } from '@microquant/contracts/rpc';
import { startRuntimeWorkers, type WindowWorker } from '@microquant/contracts/runtime-worker';
import { ACCOUNT_DRIVE, isGitServer, STORAGE_DRIVE_TOKEN, STORAGE_REPO_TOKEN, type DriveTokenRequest, type RepoTokenRequest } from '@microquant/contracts/storage';
import { windowAccountDrive, type AccountSignIn } from './account-drive.ts';
import { WindowAssistantKey, type KeyStorage } from './assistant-key.ts';
import { WindowDriveSignIn, type DriveSignInOptions } from './drive-sign-in.ts';
import { Gateway } from './gateway.ts';
import { WindowHostTokens, type GitSignInOptions } from './host-tokens.ts';
import { AiAccess, type AccountAccess } from './managed-ai.ts';
import {
  workerAiCalls, workerSavedChats, workerAllowedPublishers, workerAssistant, workerBundles, workerCodeImport, workerCodeReview, workerDagboardRepository, workerDagCompute,
  workerFunctionCatalog, workerOperations, workerPackageSources, workerRuntimeCatalog, workerSettingsRepository, workerSnapshots, workerWidgets,
  type OperationRunner,
} from './ports.ts';
import { windowSources } from './sources.ts';
import { windowWorkspaceSources } from './workspace-sources.ts';
import {
  followVisibility, REPO_HOSTS, windowPicker, windowStorage, type FolderPicker, type PageVisibility, type StorageManagerLike,
} from './workspace-storage.ts';

export { expiry, WindowAccountDrive, type AccountDriveOptions, type AccountSignIn } from './account-drive.ts';
export type { KeyStorage, KeyStore } from './assistant-key.ts';
export type { AccountAccess } from './managed-ai.ts';
export {
  RENEW_BEFORE_MS, RENEW_RETRY_MS, SIGN_IN_GRACE_MS, SIGN_IN_WAIT_MS, WindowDriveSignIn, type DrivePick, type DriveSignInConfig, type DriveSignInOptions,
  type SignInChannel, type SignInOptions, type SignInWindow, type Timers,
} from './drive-sign-in.ts';
export type { GitSignInConfig, GitSignInOptions } from './host-tokens.ts';
export type { OperationRunner } from './ports.ts';
export type { FolderPicker, PageVisibility, PickedFolder, StorageManagerLike } from './workspace-storage.ts';

export interface WorkerBackend extends Backend {
  bundles: Bundles;
  assistantKey: AssistantKey;
  aiCalls: AiCalls;
  savedChats: SavedChats;
  hostTokens: HostTokens;
  snapshots: Snapshots;
  storage: WorkspaceStorage;
  codeImport: CodeImport;
  codeReview: CodeReview;
  sources: Sources;
  workspaceSources: WorkspaceSources;
  widgets: Widgets;
  /** Runs one AI operation, for the app in an AI client's frame. */
  operations: OperationRunner;
  /** The user's sign-in to each cloud drive the app offers: none where it offers none. */
  drives?: WindowDriveSignIn;
  /** Stops listening to the monoserver and to the other tabs, and closes the port. Calls in progress never settle. */
  close(): void;
}

export interface WorkerBackendOptions {
  /** Where to keep the user's AI key and git host tokens: by default, the window's sessionStorage and localStorage. */
  keyStorage?: KeyStorage;
  /**
   * The StorageManager that reports on the workspace's storage and asks the browser to keep it: by
   * default, the window's navigator.storage, looked up at each call. Null for none.
   */
  storageManager?: StorageManagerLike | null;
  /**
   * The folder picker that chooses a folder to keep the workspace in too, and the
   * folder of a source from outside or of a folder source: by default, the window's
   * showDirectoryPicker, where it has one. Null for none: the storage port then has no chooseFolder,
   * allowFolder, useBrowser or upgradeFolder, the sources port no pickFolder, the workspace sources
   * port no pickFolder or allowFolder, and the monoserver hears nothing of the page's visibility.
   */
  folderPicker?: FolderPicker | null;
  /** The page whose visibility the folder's syncs follow: by default, the window's document. */
  page?: PageVisibility | null;
  /**
   * Whether the widgets port has the sources packages may be downloaded from, and the
   * publishers they may come from, and so Settings' Sources, Publishers and Install from
   * npm. The app asks for them unless the browser turns them off (its flags.ts). Default: off. The
   * packages installed from one are listed either way.
   */
  packageSources?: boolean;
  /**
   * The cloud drives the app offers, each with its sign-in, and the app's sign-in page,
   * which the window keeps the user's sign-in to in `keyStorage`, as it keeps the AI key, and gives
   * the monoserver the access token of, with fakes of the window's sign-in window, channel, fetch
   * and timers in tests. The storage port then keeps the workspace in a folder in one, and the
   * monoserver's folder syncs follow the page's visibility. Default: none.
   */
  drives?: Omit<DriveSignInOptions, 'give' | 'storage'>;
  /**
   * The git hosts the user may connect with one click, each with its sign-in, and the app's
   * sign-in page for them, with the window's means in tests. Default: none, so the user pastes a
   * token for each.
   */
  gitSignIns?: GitSignInOptions;
  /**
   * The subscriber's sign-in, where the app offers one: without an AI key of their own, a
   * signed-in subscriber's assistant runs on their managed AI credits, which the assistant port then
   * reads. Default: none, so the assistant needs the user's key.
   */
  account?: AccountAccess;
  /**
   * The app's sign-in to the subscriber's account, for keeping the workspace there, where it offers
   * one: the storage port then keeps the workspace in a folder in the account too, which the
   * window gives the monoserver the ID token for, and the monoserver's folder syncs follow the
   * page's visibility. Default: none.
   */
  accountDrive?: AccountSignIn;
  /**
   * The app's language, read at each question, which the assistant answers in unless the user
   * writes in another. Default: none, so the assistant answers in the user's.
   */
  language?: () => string;
}

export interface ConnectWorkerOptions extends WorkerBackendOptions {
  /** Starts a worker of each runtime the monoserver may run bricks in, by its name, such as `_root.lib/pyodide`. Default: none. */
  runtimes?: Readonly<Record<string, () => WindowWorker>>;
}

/** The ports over a MessagePort whose other end the monoserver serves. */
export function createWorkerBackend(
  port: Endpoint & { close?(): void },
  {
    keyStorage, storageManager, folderPicker = windowPicker(), page = globalThis.document, packageSources = false, drives, account, accountDrive: accountSignIn,
    language, gitSignIns,
  }: WorkerBackendOptions = {},
): WorkerBackend {
  const client = new Client(port);
  const gateway = new Gateway(client);
  const assistantKey = new WindowAssistantKey(keyStorage);
  // The monoserver holds the token of each host the workspace can be kept in a repo on, and of each git server by its URL,
  // and of each repo with a token of its own
  const hostTokens = new WindowHostTokens(keyStorage, (host, token, path) => ((REPO_HOSTS as readonly string[]).includes(host) || isGitServer(host)
    ? gateway.call(STORAGE_REPO_TOKEN, { host, ...(path !== undefined && { path }), ...(token !== undefined && { token }) } satisfies RepoTokenRequest)
    : Promise.resolve()), gitSignIns);
  const ai = new AiAccess(assistantKey, account);
  const keyMetadata = async (model?: string) => ({
    ...(await ai.metadata(model)),
    ...(language !== undefined && { [AI_LANGUAGE_METADATA]: language() }),
  });
  const driveSignIn = drives === undefined ? undefined : new WindowDriveSignIn({
    ...drives,
    give: (drive, token) => gateway.call(STORAGE_DRIVE_TOKEN, { drive, ...(token !== undefined && { token }) } satisfies DriveTokenRequest),
    ...(keyStorage !== undefined && { storage: keyStorage }),
  });
  const accountDrive = accountSignIn === undefined ? undefined : windowAccountDrive(
    gateway, accountSignIn, (token) => gateway.call(STORAGE_DRIVE_TOKEN, { drive: ACCOUNT_DRIVE, ...(token !== undefined && { token }) } satisfies DriveTokenRequest),
  );
  // Every browser can keep the workspace in a repo, whose syncs follow the tab's visibility,
  // after renewing the sign-ins that a sleeping computer's timers left due
  const unfollow = followVisibility(gateway, page, () => Promise.all([driveSignIn?.wake(), accountDrive?.wake(), hostTokens.wake()]));
  return {
    dagCompute: workerDagCompute(gateway),
    functionCatalog: workerFunctionCatalog(gateway),
    dagboardRepository: workerDagboardRepository(gateway),
    settingsRepository: workerSettingsRepository(gateway),
    assistant: workerAssistant(gateway, keyMetadata, ai.offersCredits ? ai : undefined),
    runtimeCatalog: workerRuntimeCatalog(gateway),
    bundles: workerBundles(gateway, (host, path) => hostTokens.metadata(host, path)),
    assistantKey,
    aiCalls: workerAiCalls(gateway),
    savedChats: workerSavedChats(gateway),
    hostTokens,
    snapshots: workerSnapshots(gateway),
    storage: windowStorage(gateway, storageManager === undefined ? undefined : () => storageManager, folderPicker, driveSignIn, accountDrive),
    codeImport: workerCodeImport(gateway, () => keyMetadata()),
    codeReview: workerCodeReview(gateway, () => keyMetadata()),
    sources: windowSources(gateway, folderPicker, driveSignIn),
    workspaceSources: windowWorkspaceSources(gateway, folderPicker, (host, path) => hostTokens.metadata(host, path)),
    widgets: {
      ...workerWidgets(gateway),
      ...(packageSources && { sources: workerPackageSources(gateway), publishers: workerAllowedPublishers(gateway) }),
    },
    operations: workerOperations(gateway),
    ...(driveSignIn !== undefined && { drives: driveSignIn }),
    close: () => {
      unfollow();
      assistantKey.close();
      hostTokens.close();
      driveSignIn?.close();
      accountDrive?.close();
      client.close();
      port.close?.();
    },
  };
}

/** What a call to a monoserver whose worker didn't start fails with. */
export const WORKER_DIDNT_START =
  "The app's server didn't start: its code didn't download, as when the connection drops. Reload the page to try again.";

/** The worker the monoserver runs in, as connectWorker uses it: a Web Worker has both. */
export interface MonoserverWorker {
  postMessage(message: unknown, transfer: Transferable[]): void;
  /** Its `error` events, one of which, a plain Event rather than an ErrorEvent, says its script didn't start. */
  addEventListener?(type: 'error', listener: (event: Event) => void): void;
}

/**
 * The ports over a new channel to the monoserver running in `worker`, which gets the channel's
 * other end, and the other end of a second channel, on which it asks the window to start
 * runtime workers. Closing the backend terminates them. Where the worker's script never starts,
 * as when it doesn't download, the worker fires a plain `error` event, and then the calls in
 * progress, and each one after, fail with UNAVAILABLE, so the page says so rather than wait. An
 * ErrorEvent, an uncaught error in a running worker, changes nothing.
 */
export function connectWorker(worker: MonoserverWorker, { runtimes = {}, ...options }: ConnectWorkerOptions = {}): WorkerBackend {
  const rpc = new MessageChannel();
  const spawner = new MessageChannel();
  worker.postMessage(CONNECT, [rpc.port2, spawner.port2]);
  const stopWorkers = startRuntimeWorkers(spawner.port1, runtimes);
  const port = failable(rpc.port1);
  worker.addEventListener?.('error', (event) => {
    if (typeof ErrorEvent === 'undefined' || !(event instanceof ErrorEvent)) {
      port.fail(WORKER_DIDNT_START);
    }
  });
  const backend = createWorkerBackend(port, options);
  return {
    ...backend,
    close: () => {
      backend.close();
      stopWorkers();
      spawner.port1.close();
    },
  };
}

/**
 * `port`, as the client's endpoint, which `fail()` turns into one that answers each call in
 * progress, and each later one, with an UNAVAILABLE error of `message`, as no server will.
 */
function failable(port: MessagePort): Endpoint & { close(): void; fail(message: string): void } {
  const listeners = new Set<(event: Event) => void>();
  // The calls posted that the server hasn't ended
  const open = new Set<number>();
  let failure: string | undefined;
  const answer = (id: number, message: string) => {
    const data: ServerMessage = { kind: 'error', id, status: { code: Code.UNAVAILABLE, message, details: [] } };
    listeners.forEach((listener) => listener(new MessageEvent('message', { data })));
  };
  port.addEventListener('message', (event) => {
    const data = event.data as Partial<ServerMessage> | null;
    if (typeof data?.id === 'number' && data.kind !== 'item') {
      open.delete(data.id);
    }
  });
  return {
    postMessage: (message: unknown) => {
      const sent = message as ClientMessage;
      if (failure !== undefined) {
        if (sent.kind === 'call') {
          const why = failure;
          queueMicrotask(() => answer(sent.id, why));
        }
        return;
      }
      if (sent.kind === 'call') {
        open.add(sent.id);
      } else {
        open.delete(sent.id);
      }
      port.postMessage(message);
    },
    addEventListener: (type, listener) => {
      listeners.add(listener);
      port.addEventListener(type, listener);
    },
    removeEventListener: (type, listener) => {
      listeners.delete(listener);
      port.removeEventListener(type, listener);
    },
    start: () => port.start(),
    close: () => port.close(),
    fail: (message: string) => {
      if (failure !== undefined) {
        return;
      }
      failure = message;
      const ids = [...open];
      open.clear();
      ids.forEach((id) => answer(id, message));
    },
  };
}
