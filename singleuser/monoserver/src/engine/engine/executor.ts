import type { FunctionMetadata, FunctionResponse } from '@microquant/contracts/shared/faasd';
import type { ValueMap } from '@microquant/contracts/shared/wire_types';

// Runs bricks, whatever their language: in the single-user edition, the Pyodide pool. A brick
// is known by its function id, and takes and returns wire_types values.
export interface FunctionExecutor {
  // The brick's metadata, or undefined when it has none. A throw counts as none.
  metadata(functionId: string, signal: AbortSignal): Promise<FunctionMetadata | undefined>;
  // Runs a brick. A throw becomes a COMPUTATION_ERROR with the thrown message. The signal aborts
  // when the computation ends or the node's timeout passes. An executor whose bricks can wait for a
  // worker, as for a seat another tab holds, calls `waiting(true)` as a brick starts to wait
  // and `waiting(false)` once it has one: the timeout stops meanwhile, and then starts again, so a
  // brick doesn't time out before it runs.
  compute(functionId: string, inputs: ValueMap | undefined, signal: AbortSignal, waiting?: (waits: boolean) => void): Promise<FunctionResponse>;
  // Starts fetching ahead what the bricks will import, as a computation starts. Never throws.
  prefetch?(functionIds: readonly string[]): void;
}
