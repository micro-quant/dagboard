// The calls the runner keeps for the call panel, where each one is, and what the runner takes and
// gives.
import type { OperationRunner } from '@microquant/backend-worker';
import type { ImportFile } from '@microquant/contracts/code-import';
import type { RunOperationResult } from '@microquant/contracts/mcp-app';
import type { StoreApi } from 'zustand';
import type { AccountSide } from '../account.ts';
import type { AppTools, HostBridge } from '../bridge.ts';
import type { RanCalls, ToolCall } from '../calls.ts';
import type { KeptFiles } from '../import-files.ts';

/** Where a call is. */
export type CallStep =
  /** The client has yet to give the call. */
  | { step: 'waiting' }
  /** A write, or start_import's data files from the model, which wait for the user to confirm them. */
  | { step: 'confirm' }
  /** start_import, which waits for the user to pick the files. */
  | { step: 'pick' }
  | { step: 'running' }
  | { step: 'done'; result: RunOperationResult }
  | { step: 'declined' }
  /** The app ran it before, or the user declined it, so it doesn't run again unless the user asks. */
  | { step: 'ran-before' }
  /**
   * It went to the user's own app tab, through the local server's relay, so the frame runs nothing,
   * with the tab's `answer` when it's an error: the user declined it, it failed, or the tab dropped it.
   */
  | { step: 'ran-in-tab'; answer?: string }
  /** The relay stopped it: the AI client cancelled it, it took too long (`timeout`), or the tab disconnected (`disconnected`). */
  | { step: 'cancelled'; why?: 'timeout' | 'disconnected' }
  /** What the client showed the app for isn't a call the app can run. */
  | { step: 'not-a-call'; reason: string }
  /** The client's frame can't run bricks, since `reason`, so it ran nothing, and `link` opens the call in the app. */
  | { step: 'cant-run'; reason: string; link: string };

export interface CallEntry {
  key: number;
  /** Whether it's the call the client shows the app for, rather than one of the app's own tools'. */
  shown: boolean;
  call?: ToolCall;
  state: CallStep;
  /** Whether the model has the outcome, or why the client refused it. Only for the shown call. */
  told?: { ok: true } | { ok: false; reason: string };
}

export interface CallsState {
  entries: CallEntry[];
}

export interface Calls {
  store: StoreApi<CallsState>;
  /** The app's own tools, for a client that calls them. */
  tools: AppTools;
  /** Runs the call that `bridge`'s client shows the app for, and hands the model its outcome. */
  runShown(bridge: HostBridge): Promise<void>;
  /** Answers the confirmation that the entry `key` asks for. */
  answer(key: number, confirmed: boolean): void;
  /** Answers the pick that the entry `key` asks for with the files picked, the code file first, or undefined when the user declined. */
  pick(key: number, files: readonly File[] | undefined): void;
  /**
   * Runs nothing from now on, since the frame can't run bricks, as `reason` says: hands the model
   * why, with the link that opens the shown call in the app, and has the app's own tools answer so.
   */
  cantRun(bridge: HostBridge, reason: string): Promise<void>;
  /** Runs the shown call again, as the user asks for a call that ran before. */
  again(key: number): Promise<void>;
  /**
   * Runs a call that the local server's relay passes the user's tab, once the user confirms
   * it if it writes, or `confirm` asks, and answers what the model gets, as the app's own tools do.
   * Once `signal` aborts, it drops its prompt, stops the operation, and the answer doesn't count.
   * `variants`, the opt-in ones the endpoint turned on as the call's message marks them, are what
   * lets an operation or a field that one of them adds run.
   */
  relayed(name: string, args: Record<string, unknown>, options?: { confirm?: boolean; signal?: AbortSignal; variants?: string[] }): Promise<RelayedResult>;
}

/** What the model gets of a relayed call. */
export interface RelayedResult {
  text: string;
  isError: boolean;
}

export interface CallsOptions {
  operations: OperationRunner;
  /** Opens the app's page at `path`. */
  navigate(path: string): void;
  /** Default: the frame's origin's. */
  ran?: RanCalls;
  /** The import's files. Default: the frame's origin's. */
  kept?: KeptFiles;
  /** The app's files, where the links to open a call go. Default: the app's base (app-origin.ts). */
  appBase?: string;
  /** The user's account, through the hosted endpoint's app-only tools, and the frame's bricks, for the hosted endpoint's calls. Default: none. */
  account?: Omit<AccountSide, 'operations'>;
}

// How a call runs: confirmed by the user even if it doesn't write, when the relay asks, and
// stopped once `signal` aborts
export interface RunOptions {
  confirm?: boolean;
  signal?: AbortSignal;
}

// start_import's files, and whether the model passed them as text, or why it has none
export type Starting = { files: ImportFile[]; text: boolean } | { problem: string };
