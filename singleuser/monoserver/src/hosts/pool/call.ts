// A call to the pool, waiting for a worker or running in one, and what it tells the engine of its
// wait. A brick's call says while it waits for a worker, a seat or a new worker's start, for the
// engine's timeout not to count the wait, so a brick that waits for another tab's seat, or for
// Pyodide to start while many tabs load, doesn't time out before it runs.

import type { CodeFile, ScanFiles } from '@microquant/contracts/runtime-worker';
import type { BrickFile } from '../host.ts';

// A call waiting for a worker or running in one. Its promise settles once: at once on abort.
export interface Call {
  method: string;
  // A brick's request in binary protobuf, a CodeFile, or ScanFiles
  body: Uint8Array | CodeFile | ScanFiles;
  // What the brick imports: its module or its code
  imports: string;
  // The data files a brick reads, or none for a call that isn't a brick's, which leaves the worker's
  files?: readonly BrickFile[];
  signal: AbortSignal;
  // When it came
  since: number;
  // Whether it runs again, after its worker's runtime failed
  again?: boolean;
  // Told when it starts to wait for a worker, and when it has one that has started, for the engine's timeout not to count the wait
  waiting?: (waits: boolean) => void;
  // Whether it was told it waits
  waits?: boolean;
  resolve(answer: unknown): void;
  reject(reason: unknown): void;
}

/** Tells the call it waits, which the engine's timeout doesn't count. */
export function startWaiting(call: Pick<Call, 'waits' | 'waiting'>): void {
  call.waits = true;
  call.waiting?.(true);
}

/** Tells a call that was told it waits that its worker has started, so the engine's timeout counts again. */
export function stopWaiting(call: Pick<Call, 'waits' | 'waiting'>): void {
  if (call.waits) {
    call.waits = false;
    call.waiting?.(false);
  }
}
