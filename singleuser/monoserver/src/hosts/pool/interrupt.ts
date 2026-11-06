// The interrupt of a cancelled brick. Where there is SharedArrayBuffer, as on a cross-origin
// isolated page, each worker has an interrupt buffer, and the pool writes SIGINT to it, for the
// brick to stop. Pyodide reads the buffer and then sets it to 0, so a SIGINT written between the
// two is lost: it's written again every RESEND_MILLISECONDS until the brick ends. A worker in
// another agent cluster, such as the app's Pyodide hosts in their opaque-origin frame, can't share
// a buffer with the pool, which then calls Interrupt on its port instead, as often, for what relays
// the port to write SIGINT to a buffer of its own; where that has none, Interrupt is UNIMPLEMENTED,
// and the worker is terminated at once. A brick that hasn't ended within the grace has its worker
// terminated, as for code in C or a blocking request, which ignore the interrupt: a worker whose
// brick ends within it is kept, since a new one takes seconds to start.

import { Code, RpcError, type Client } from '@microquant/contracts/rpc';
import { INTERRUPT_RUNTIME_WORKER, SIGINT } from '@microquant/contracts/runtime-worker';
import { RESEND_MILLISECONDS } from './limits.ts';

/** A worker a cancelled brick runs in: its interrupt buffer, or the Interrupt call's, and its client. */
export interface Interruptible {
  interrupt: Uint8Array | 'call';
  client: Pick<Client, 'unary'>;
}

/**
 * Asks the brick `running` in `worker` to stop, now and every RESEND_MILLISECONDS until it ends,
 * and calls `terminate` if it hasn't ended within `grace` ms, or at once where Interrupt is
 * UNIMPLEMENTED.
 */
export function interruptUntilEnded(worker: Interruptible, running: Promise<unknown>, grace: number, terminate: () => void): void {
  // A write that finds 0 counts a read
  const buffer = worker.interrupt;
  let ended = false;
  let sent = 0;
  let read = 0;
  const send = (): void => {
    if (buffer === 'call') {
      worker.client.unary(INTERRUPT_RUNTIME_WORKER, {}).catch((err: unknown) => {
        // Unless the brick ended first, and the worker may run the next one
        if (!ended && err instanceof RpcError && err.code === Code.UNIMPLEMENTED) {
          terminate();
        }
      });
    } else if (Atomics.exchange(buffer, 0, SIGINT) === 0 && sent > 0) {
      read++;
    }
    sent++;
  };
  send();
  const again = setInterval(send, RESEND_MILLISECONDS);
  const timer = setTimeout(() => {
    // Whether Python read it tells a brick that ignores SIGINT from one that doesn't see it, as
    // in WebKit's cancels that end in a new worker
    const reads = buffer === 'call' ? `sent by ${sent} Interrupt calls` : `which Python read ${read} times of ${sent}`;
    console.warn(`A cancelled brick didn't stop within ${grace} ms of SIGINT, ${reads}, so its worker is terminated`);
    terminate();
  }, grace);
  const clear = (): void => {
    ended = true;
    clearInterval(again);
    clearTimeout(timer);
  };
  running.then(clear, clear);
}
