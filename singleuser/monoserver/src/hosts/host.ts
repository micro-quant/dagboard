// A runtime host runs bricks in one runtime, such as Pyodide's Python, with the four
// methods of faasd-worker's WorkerService that bricks need,
// on the shared messages of faasd.proto. A host for another language implements the same four,
// and nothing else changes. The pool is one, over workers that each serve the four over
// postMessage (@microquant/contracts/runtime-worker). A brick's call brings the workspace's data
// files it reads, which the host gives the worker that runs it.

import type {
  ComputeTmpFnRequest, ComputeWorkerRequest, ExtractTmpFnMetadataRequest, FunctionMetadata, FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';

/**
 * Runs bricks in one runtime. Each call takes no call metadata, so no AI key reaches a host, and a
 * signal, whose abort cancels it: it then rejects with the signal's reason. A failure rejects with
 * an RpcError with faasd-worker's code: NOT_FOUND for a library brick the runtime doesn't have,
 * INTERNAL for code that doesn't compile or a result that can't be encoded. A brick's own error is
 * no failure: it comes back in the FunctionResponse, with its logs.
 */
export interface RuntimeHost {
  /** The most bricks it runs at once. */
  readonly workerLimit: number;
  /**
   * Runs a library brick, which `request.request.function_id` names as `<package>.<module.path>`,
   * where it reads `files` at `data/<path>`. A host whose bricks can wait for a worker, as for a
   * seat another tab holds, calls `waiting(true)` as the brick starts to wait and
   * `waiting(false)` once it has one.
   */
  compute(request: ComputeWorkerRequest, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<FunctionResponse>;
  /** Runs a temporary brick, from its code, where it reads `files` at `data/<path>`, calling `waiting` as compute() does. */
  computeTmpFn(request: ComputeTmpFnRequest, signal: AbortSignal, files?: readonly BrickFile[], waiting?: (waits: boolean) => void): Promise<FunctionResponse>;
  /** Reads a temporary brick's metadata from its code, calling `waiting` as compute() does. */
  extractTmpFnMetadata(request: ExtractTmpFnMetadataRequest, signal: AbortSignal, waiting?: (waits: boolean) => void): Promise<FunctionMetadata>;
  /** Checks that a brick's code compiles, and rejects saying where it doesn't. */
  validateSyntax(request: ExtractTmpFnMetadataRequest, signal: AbortSignal): Promise<void>;
  /**
   * Starts fetching ahead the packages that a library's bricks import, as the library declares
   * them in its pyproject.toml's [tool.bricks] packages: those of `library`, a library of
   * the runtime's release, by its package's name, or, without it, of the library this host's own
   * workers get with Start. Never throws. Absent where nothing is fetched ahead.
   */
  prefetch?(library?: string): void;
}

/** A workspace data file that a brick reads, with its bytes' digest, so a worker that has it isn't sent it again. */
export interface BrickFile {
  /** Its path in the workspace's data files, such as `sales/Orders.csv`, which the brick reads as `data/sales/Orders.csv`. */
  path: string;
  bytes: Uint8Array;
  /** The bytes' SHA-256, in hex. */
  digest: string;
}

/** The hosts, each under the name of the runtime it runs, such as `_root.lib/pyodide` (runtimeName). */
export type RuntimeHosts = ReadonlyMap<string, RuntimeHost>;

/** A runtime's name, `<org>.<bucket>/<name>`, as faasd-central writes an environment in an id: `_root.lib/pyodide`. */
export const runtimeName = ({ org, bucket, name }: RuntimeEnvironmentId): string => `${org}.${bucket}/${name}`;
