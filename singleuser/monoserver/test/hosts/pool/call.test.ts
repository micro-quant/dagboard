// A call to the pool: what it tells the engine of its wait, and the check of its worker's answer,
// in bytes for a brick's call and in text for the analyser's or the scan's.
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { bytesAnswer, startWaiting, stopWaiting, textAnswer } from '../../../src/hosts/pool/call.ts';

describe('a call to the pool', () => {
  it('tells the engine it waits, and that it stopped waiting only once it was told it waits', () => {
    const told: boolean[] = [];
    const call: { waits?: boolean; waiting: (waits: boolean) => void } = { waiting: (waits) => told.push(waits) };
    stopWaiting(call);
    expect(told).toEqual([]);
    startWaiting(call);
    stopWaiting(call);
    stopWaiting(call);
    expect(told).toEqual([true, false]);
  });

  it('takes a worker\'s answer in bytes or text, and fails with INTERNAL on any other', () => {
    const bytes = new Uint8Array([1, 2]);
    expect(bytesAnswer('mq.faasd.RuntimeWorker/Compute', bytes)).toBe(bytes);
    expect(textAnswer('singleuser.RuntimeWorker/AnalyzeCode', '{}')).toBe('{}');
    expect(() => bytesAnswer('mq.faasd.RuntimeWorker/Compute', '{}')).toThrow(new RpcError(Code.INTERNAL, 'the runtime worker answered mq.faasd.RuntimeWorker/Compute with no bytes'));
    expect(() => textAnswer('singleuser.RuntimeWorker/AnalyzeCode', bytes)).toThrow(new RpcError(Code.INTERNAL, 'the runtime worker answered singleuser.RuntimeWorker/AnalyzeCode with no text'));
  });
});
