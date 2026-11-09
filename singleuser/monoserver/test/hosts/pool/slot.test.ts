// What the pool keeps of each worker: its interrupt, its Start and the libraries it waits for, a
// promise that rejects once it stops, and what it's doing.
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { markIdle, markRunning, newInterrupt, startFiles, startRequest, untilStopped } from '../../../src/hosts/pool/slot.ts';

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

  it('gets Start at once without libraries to wait for, and otherwise the libraries\' packages before its own', async () => {
    const own = [{ path: 'pyproject.toml', data: new Uint8Array() }];
    const library = [{ path: 'mq/__init__.py', data: new Uint8Array() }];
    const rLibrary = { name: 'rexamples', version: '1.0.0', packages: [], sources: [], bricks: [] };
    expect(startFiles({ packages: own })).toBeUndefined();
    expect(startFiles({})).toBeUndefined();
    await expect(startFiles({ packages: own, libraries: Promise.resolve(library) })).resolves.toEqual([[...library, ...own], undefined]);
    await expect(startFiles({ libraries: Promise.resolve(library), rLibraries: Promise.resolve([rLibrary]) })).resolves.toEqual([library, [rLibrary]]);
    await expect(startFiles({ packages: own, rLibraries: Promise.resolve([rLibrary]) })).resolves.toEqual([own, [rLibrary]]);
  });

  it('gets its own packages alone, and no R libraries, where the libraries it waits for reject', async () => {
    const own = [{ path: 'pyproject.toml', data: new Uint8Array() }];
    const failed = Promise.reject(new Error('no archive'));
    await expect(startFiles({ packages: own, libraries: failed, rLibraries: failed })).resolves.toEqual([own, undefined]);
    await expect(startFiles({ libraries: failed })).resolves.toEqual([undefined, undefined]);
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
