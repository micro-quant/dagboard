// What the pool keeps of each worker: its interrupt, its Start, a promise that rejects once it
// stops, and what it's doing.
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { markIdle, markRunning, newInterrupt, startRequest, untilStopped } from '../../../src/hosts/pool/slot.ts';

describe('a worker of the pool', () => {
  it('gets a buffer, the Interrupt call or nothing to be interrupted with', () => {
    expect(newInterrupt('call')).toBe('call');
    expect(newInterrupt(false)).toBeUndefined();
    const buffer = newInterrupt(true);
    expect(buffer).toBeInstanceOf(Uint8Array);
    expect(buffer instanceof Uint8Array && buffer.buffer).toBeInstanceOf(SharedArrayBuffer);
  });

  it('gets Start with its assets, and its buffer and a library\'s files only when it has them', () => {
    const interrupt = new Uint8Array(new SharedArrayBuffer(1));
    const packages = [{ path: 'pyproject.toml', data: new Uint8Array() }];
    expect(startRequest('https://app.test/a/', 'call', [])).toEqual({ assets: 'https://app.test/a/' });
    expect(startRequest('https://app.test/a/', interrupt, packages)).toEqual({ assets: 'https://app.test/a/', interrupt, packages });
  });

  it('settles as its call does, or rejects with why it stopped', async () => {
    const slot = { onStop: new Set<(reason: RpcError) => void>() };
    await expect(untilStopped(slot, Promise.resolve('answer'))).resolves.toBe('answer');
    expect(slot.onStop.size).toBe(0);
    const pending = untilStopped(slot, new Promise(() => {}));
    const reason = new RpcError(Code.INTERNAL, 'the runtime worker stopped');
    slot.onStop.forEach((onStop) => onStop(reason));
    await expect(pending).rejects.toBe(reason);
    await expect(untilStopped({ ...slot, stopped: reason }, Promise.resolve('late'))).rejects.toBe(reason);
  });

  it('says what it runs, then is idle after it, with a SIGINT the brick didn\'t read cleared', () => {
    const slot = { interrupt: new Uint8Array(1), busy: true, doing: 'starting', since: 0 };
    markRunning(slot, 'mq.faasd.RuntimeWorker/Compute');
    expect(slot.doing).toBe('running mq.faasd.RuntimeWorker/Compute');
    expect(slot.since).toBeGreaterThan(0);
    slot.interrupt[0] = 2;
    markIdle(slot, 'mq.faasd.RuntimeWorker/Compute');
    expect(slot).toMatchObject({ busy: false, doing: 'idle after mq.faasd.RuntimeWorker/Compute' });
    expect(slot.interrupt[0]).toBe(0);
  });
});
