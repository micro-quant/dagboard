// A worker of the pool and what the pool knows of it: the assets it started from, its interrupt,
// its seat, whether Start has answered, why it stopped, what it imported, the data files it has,
// and what it's doing and since when, which describe() says; and the Start a new worker gets, with
// the libraries' packages and R libraries it waits for.

import type { Client, RpcError } from '@microquant/contracts/rpc';
import type { PackageFile, RLibrary, RuntimeWorker, StartRuntimeWorker } from '@microquant/contracts/runtime-worker';
import type { Seat } from '../seats.ts';
import type { WorkerPoolOptions } from './options.ts';

// A worker and what the pool knows of it
export interface Slot {
  worker: RuntimeWorker;
  // The assets it started from
  assets: string;
  // Whether it stops once its call ends, as after the libraries Start gave it changed
  retired?: true;
  client: Client;
  // Its interrupt buffer, or the Interrupt call's
  interrupt?: Uint8Array | 'call';
  // The seat it holds, with seats
  seat?: Seat;
  // Settles when Start answers
  started: Promise<unknown>;
  // Whether Start has answered
  ready?: boolean;
  // Why the worker stopped, by itself or terminated, once it has
  stopped?: RpcError;
  // Called when it stops, by the calls in it
  onStop: Set<(reason: RpcError) => void>;
  imported: Set<string>;
  // The digest of each data file it has, by path, or '' for a file it may have, after a failed PutDataFiles
  files: Map<string, string>;
  busy: boolean;
  // Whether its brick was cancelled and hasn't ended yet, so it may soon take the next
  interrupting: boolean;
  // What it's doing, and since when, which describe() says
  doing: string;
  since: number;
}

/**
 * How a new worker is interrupted, as the pool's `interrupts` says: a buffer of its own over a
 * SharedArrayBuffer, the Interrupt call, or nothing, so a cancel terminates it.
 */
export function newInterrupt(interrupts: boolean | 'call'): Uint8Array | 'call' | undefined {
  return interrupts === 'call' ? 'call' : interrupts ? new Uint8Array(new SharedArrayBuffer(1)) : undefined;
}

/** A new worker, busy starting, which has its first call waiting for it. */
export function newSlot(worker: RuntimeWorker, assets: string, client: Client, interrupt: Uint8Array | 'call' | undefined, seat?: Seat): Slot {
  return {
    worker, assets, client, interrupt, started: Promise.resolve(), onStop: new Set(), imported: new Set(), files: new Map(), busy: true, interrupting: false,
    doing: 'starting', since: Date.now(), ...(seat !== undefined && { seat }),
  };
}

/** The Start a new worker gets: the assets, its interrupt buffer, if it has one, libraries' files, if any, and R libraries, if any. */
export function startRequest(
  assets: string, interrupt: Uint8Array | 'call' | undefined, packages: readonly PackageFile[] | undefined, rLibraries?: readonly RLibrary[],
): StartRuntimeWorker {
  return {
    assets, ...(interrupt instanceof Uint8Array && { interrupt }), ...(packages !== undefined && packages.length > 0 && { packages: [...packages] }),
    ...(rLibraries !== undefined && rLibraries.length > 0 && { rLibraries: [...rLibraries] }),
  };
}

/** The packages and R libraries a new worker's Start gets, once those it waits for settle. */
type StartFiles = [packages: readonly PackageFile[] | undefined, rLibraries: readonly RLibrary[] | undefined];

/**
 * What a new worker's Start gets, once the pool's `libraries` and `rLibraries` settle: the
 * libraries' packages before its own `packages`, or `packages` alone where they reject, and the R
 * libraries, or none where they reject. Undefined where the pool has neither, so Start goes at
 * once with `packages`.
 */
export function startFiles({ packages, libraries, rLibraries }: Pick<WorkerPoolOptions, 'packages' | 'libraries' | 'rLibraries'>): Promise<StartFiles> | undefined {
  if (libraries === undefined && rLibraries === undefined) {
    return undefined;
  }
  const python = typeof libraries === 'function' ? libraries() : libraries;
  const r = typeof rLibraries === 'function' ? rLibraries() : rLibraries;
  return Promise.all([
    python === undefined ? packages : python.then((own) => [...own, ...(packages ?? [])], () => packages),
    r?.catch(() => undefined),
  ]);
}

/** Settles as `promise` does, or rejects with why the worker stopped, if it stops first. */
export function untilStopped<T>(slot: Pick<Slot, 'stopped' | 'onStop'>, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (slot.stopped !== undefined) {
      reject(slot.stopped);
      return;
    }
    slot.onStop.add(reject);
    promise.then(resolve, reject).finally(() => slot.onStop.delete(reject));
  });
}

/** Marks the worker running `method`, from now. */
export function markRunning(slot: Pick<Slot, 'doing' | 'since'>, method: string): void {
  slot.doing = `running ${method}`;
  slot.since = Date.now();
}

/** Marks the worker idle after `method`, from now, with its interrupt buffer cleared for the next brick. */
export function markIdle(slot: Pick<Slot, 'interrupt' | 'busy' | 'doing' | 'since'>, method: string): void {
  // A SIGINT the brick ended before reading would stop the next one. What answers Interrupt
  // clears its own buffer before the brick's answer
  if (slot.interrupt instanceof Uint8Array) {
    Atomics.store(slot.interrupt, 0, 0);
  }
  slot.busy = false;
  slot.doing = `idle after ${method}`;
  slot.since = Date.now();
}
