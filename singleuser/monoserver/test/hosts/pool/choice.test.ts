// The pool's decisions on its workers and calls: the idle worker a call gets, whether it may start
// another, whether a seat that came is still needed, which idle worker gives up its seat, and
// which failures run a call once more.
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import {
  hasRoom, idleWorker, longestIdle, mayRunAgain, needsWorker, runtimeFailure, startFailure, stopReason,
} from '../../../src/hosts/pool/choice.ts';

const worker = (name: string, busy: boolean, imported: string[] = [], since = 0) => ({ name, busy, imported: new Set(imported), since, interrupting: false });

describe('the pool\'s choices', () => {
  it('gives a call the idle worker that imported what it imports, or else the first idle one', () => {
    const slots = [worker('w1', true, ['module a']), worker('w2', false), worker('w3', false, ['module a'])];
    expect(idleWorker(slots, 'module a')?.name).toBe('w3');
    expect(idleWorker(slots, 'module b')?.name).toBe('w2');
    expect(idleWorker([worker('w1', true)], 'module a')).toBeUndefined();
  });

  it('starts another worker below the limit, unless one is ending a cancelled brick', () => {
    expect(hasRoom([], 1)).toBe(true);
    expect(hasRoom([{ interrupting: false }], 2)).toBe(true);
    expect(hasRoom([{ interrupting: false }], 1)).toBe(false);
    expect(hasRoom([{ interrupting: true }], 2)).toBe(false);
  });

  it('needs a seat that came only while a call waits and every worker, fewer than the limit, is busy', () => {
    expect(needsWorker(false, 1, [{ busy: true }], 2)).toBe(true);
    expect(needsWorker(false, 1, [], 1)).toBe(true);
    expect(needsWorker(true, 1, [], 1)).toBe(false);
    expect(needsWorker(false, 0, [], 1)).toBe(false);
    expect(needsWorker(false, 1, [{ busy: false }], 2)).toBe(false);
    expect(needsWorker(false, 1, [{ busy: true }], 1)).toBe(false);
  });

  it('has the worker idle the longest, past the yield, give up its seat', () => {
    const slots = [worker('w1', false, [], 3_000), worker('w2', false, [], 1_000), worker('w3', true, [], 0), worker('w4', false, [], 9_000)];
    expect(longestIdle(slots, 10_000, 5_000)?.name).toBe('w2');
    expect(longestIdle(slots, 10_000, 9_500)).toBeUndefined();
  });

  it('runs a call again once, unless it was cancelled', () => {
    const signal = new AbortController().signal;
    expect(mayRunAgain({ signal })).toBe(true);
    expect(mayRunAgain({ signal, again: true })).toBe(false);
    expect(mayRunAgain({ signal: AbortSignal.abort() })).toBe(false);
  });

  it('runs a call again for a failed Start or an UNAVAILABLE runtime, but not once the worker stopped', () => {
    const unavailable = new RpcError(Code.UNAVAILABLE, 'Pyodide failed');
    const internal = new RpcError(Code.INTERNAL, 'Start failed');
    const stopped = new RpcError(Code.INTERNAL, 'the runtime worker stopped');
    expect(startFailure(internal, {})).toBe(internal);
    expect(startFailure(internal, { stopped })).toBeUndefined();
    expect(startFailure(new Error('not an RpcError'), {})).toBeUndefined();
    expect(runtimeFailure(unavailable, {})).toBe(unavailable);
    expect(runtimeFailure(internal, {})).toBeUndefined();
    expect(runtimeFailure(unavailable, { stopped })).toBeUndefined();
  });

  it('stops a worker whose Start failed with its error, or INTERNAL for what isn\'t an RpcError', () => {
    const err = new RpcError(Code.UNAVAILABLE, 'a trap');
    expect(stopReason(err)).toBe(err);
    const other = stopReason(new Error('boom'));
    expect(other.code).toBe(Code.INTERNAL);
    expect(other.message).toContain('boom');
  });
});
