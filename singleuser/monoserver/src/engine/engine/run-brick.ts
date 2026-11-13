// A brick's run in a computation, with its node's timeout.

import type { FunctionNode } from '@microquant/contracts/shared/dag';
import type { FunctionResponse } from '@microquant/contracts/shared/faasd';
import type { ValueMap } from '@microquant/contracts/shared/wire_types';
import { NodeErr } from '../errors.ts';
import { functionResults, type FunctionResults } from '../functions.ts';
import type { FunctionExecutor } from './executor.ts';
import { messageOf } from '../../errors.ts';

/**
 * How long a brick may run when its node sets no timeout: 150 s, multi-user's cap, which is the
 * API gateway's per call.
 */
export const DEFAULT_TIMEOUT_MILLISECONDS = 150_000;

// Runs a brick, until its node's timeout or the end of the computation, whichever comes first.
// Either aborts the brick's signal, so one signal cancels a brick in every runtime host. The
// timeout stops while the executor says the brick waits for a worker, as for a seat that other
// tabs hold, and starts again once it has one.
export async function computeFunction(executor: FunctionExecutor, signal: AbortSignal, fn: FunctionNode, inputs: ValueMap | undefined): Promise<FunctionResults> {
  const milliseconds = fn.timeoutMilliseconds > 0 ? fn.timeoutMilliseconds : DEFAULT_TIMEOUT_MILLISECONDS;
  const controller = new AbortController();
  const abort = (): void => controller.abort(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let arm = (): void => {};
  const timedOut = new Promise<FunctionResults>((resolve) => {
    arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        settled = true;
        const message = `timed out after ${milliseconds} ms`;
        // Settled before the abort, so the brick's own answer to it comes too late
        resolve({ error: new NodeErr('COMPUTATION_ERROR', message).wire, logs: [] });
        controller.abort(new DOMException(message, 'TimeoutError'));
      }, milliseconds);
    };
    arm();
  });
  const waiting = (waits: boolean): void => {
    if (settled) {
      return;
    }
    if (waits) {
      clearTimeout(timer);
    } else {
      arm();
    }
  };
  try {
    return await Promise.race([runFunction(executor, fn, inputs, controller.signal, waiting), timedOut]);
  } finally {
    settled = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

async function runFunction(executor: FunctionExecutor, fn: FunctionNode, inputs: ValueMap | undefined, signal: AbortSignal, waiting: (waits: boolean) => void): Promise<FunctionResults> {
  let resp: FunctionResponse;
  try {
    resp = await executor.compute(fn.functionId, inputs, signal, waiting);
  } catch (e) {
    return { error: new NodeErr('COMPUTATION_ERROR', messageOf(e)).wire, logs: [] };
  }
  return functionResults(resp);
}
