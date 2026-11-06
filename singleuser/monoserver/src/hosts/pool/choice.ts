// The pool's decisions, on what it knows of its workers and calls. Calls wait in the order they
// came, so with one worker they run in that order every time. A call gets an idle worker that
// already imported what it imports, its module or its code, before the first idle one, so its
// packages are loaded. A new worker starts only while the pool has fewer than its limit and none
// is ending a cancelled brick: the next brick waits for that worker, which a new one would take
// seconds to replace, rather than start another, as in WebKit, which says any machine with fewer
// than 8 cores has 4. A call runs once more, in another worker, when its worker's runtime failed
// or its Start did, unless it ran again before or was cancelled.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { Call } from './call.ts';
import type { Slot } from './slot.ts';

/** The idle worker a call gets: the first that imported what it imports, or else the first idle one. */
export function idleWorker<S extends Pick<Slot, 'busy' | 'imported'>>(slots: readonly S[], imports: string): S | undefined {
  const idle = slots.filter((slot) => !slot.busy);
  return idle.find((s) => s.imported.has(imports)) ?? idle[0];
}

/** Whether the pool may start another worker: it has fewer than its limit, and none is ending a cancelled brick. */
export function hasRoom(slots: readonly Pick<Slot, 'interrupting'>[], workerLimit: number): boolean {
  return slots.length < workerLimit && !slots.some((slot) => slot.interrupting);
}

/** Whether a seat that came still needs a new worker: a call waits, and every worker, fewer than the limit, is busy. */
export function needsWorker(closed: boolean, waiting: number, slots: readonly Pick<Slot, 'busy'>[], workerLimit: number): boolean {
  return !closed && waiting > 0 && slots.length < workerLimit && slots.every((slot) => slot.busy);
}

/** The worker idle the longest, of those idle for `yieldAfter` or more by `now`, which gives up its seat first. */
export function longestIdle<S extends Pick<Slot, 'busy' | 'since'>>(slots: readonly S[], now: number, yieldAfter: number): S | undefined {
  return slots.filter((slot) => !slot.busy && now - slot.since >= yieldAfter).sort((a, b) => a.since - b.since)[0];
}

/** Whether a call whose worker failed may run once more: it hasn't run again before, and isn't cancelled. */
export function mayRunAgain(call: Pick<Call, 'again' | 'signal'>): boolean {
  return !call.again && !call.signal.aborted;
}

/** The error of a worker's failed Start that runs its call again: Start's own, rather than the worker stopping. */
export function startFailure(err: unknown, slot: Pick<Slot, 'stopped'>): RpcError | undefined {
  return err instanceof RpcError && slot.stopped === undefined ? err : undefined;
}

/** The error of a call that says its worker's runtime failed, UNAVAILABLE, unless the worker stopped first. */
export function runtimeFailure(err: unknown, slot: Pick<Slot, 'stopped'>): RpcError | undefined {
  return err instanceof RpcError && err.code === Code.UNAVAILABLE && slot.stopped === undefined ? err : undefined;
}

/** The reason a worker whose Start failed stops with. */
export function stopReason(err: unknown): RpcError {
  return err instanceof RpcError ? err : new RpcError(Code.INTERNAL, String(err));
}
