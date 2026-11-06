// The interrupt of a cancelled brick on a fake clock: SIGINT written again until the brick ends,
// the reads counted, the worker terminated after the grace or kept when the brick ends within it,
// and the Interrupt call, which terminates at once where it's UNIMPLEMENTED.
import { Code, RpcError } from '@microquant/contracts/rpc';
import { INTERRUPT_RUNTIME_WORKER, SIGINT } from '@microquant/contracts/runtime-worker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { interruptUntilEnded } from '../../../src/hosts/pool/interrupt.ts';
import { RESEND_MILLISECONDS } from '../../../src/hosts/pool/limits.ts';

const GRACE = 1_000;
const noCalls = { unary: (): Promise<unknown> => Promise.reject(new Error('no call expected')) };

describe('the interrupt of a cancelled brick', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('writes SIGINT again until the brick ends, and keeps a worker whose brick ends within the grace', async () => {
    const buffer = new Uint8Array(1);
    let end!: () => void;
    const running = new Promise<void>((resolve) => (end = resolve));
    const terminate = vi.fn();
    interruptUntilEnded({ interrupt: buffer, client: noCalls }, running, GRACE, terminate);
    expect(buffer[0]).toBe(SIGINT);
    // Python reads it and sets it to 0, and the next write finds that
    buffer[0] = 0;
    vi.advanceTimersByTime(RESEND_MILLISECONDS);
    expect(buffer[0]).toBe(SIGINT);
    end();
    await running;
    buffer[0] = 0;
    vi.advanceTimersByTime(GRACE);
    expect(buffer[0]).toBe(0);
    expect(terminate).not.toHaveBeenCalled();
  });

  it('terminates the worker after the grace, saying how many of the SIGINTs Python read', () => {
    const buffer = new Uint8Array(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const terminate = vi.fn();
    interruptUntilEnded({ interrupt: buffer, client: noCalls }, new Promise(() => {}), GRACE, terminate);
    buffer[0] = 0;
    vi.advanceTimersByTime(GRACE - 1);
    expect(terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^A cancelled brick didn't stop within 1000 ms of SIGINT, which Python read 1 times of \d+, so its worker is terminated$/));
  });

  it('calls Interrupt as often, and terminates at once where it\'s UNIMPLEMENTED', async () => {
    const methods: string[] = [];
    let answer: () => Promise<unknown> = () => Promise.resolve({});
    const client = {
      unary: (method: string): Promise<unknown> => {
        methods.push(method);
        return answer();
      },
    };
    const terminate = vi.fn();
    interruptUntilEnded({ interrupt: 'call', client }, new Promise(() => {}), GRACE, terminate);
    vi.advanceTimersByTime(RESEND_MILLISECONDS);
    expect(methods).toEqual([INTERRUPT_RUNTIME_WORKER, INTERRUPT_RUNTIME_WORKER]);
    answer = () => Promise.reject(new RpcError(Code.UNIMPLEMENTED, 'no buffer'));
    vi.advanceTimersByTime(RESEND_MILLISECONDS);
    await vi.advanceTimersByTimeAsync(0);
    expect(terminate).toHaveBeenCalledTimes(1);
  });
});
