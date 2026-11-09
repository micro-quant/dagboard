// Runs one call: confirms a write, or takes start_import's files, runs it (operate.ts), and opens
// its page, or drops its prompt once the relay stops it, as the user's Don't does.
import { confirmedInApp, START_IMPORT, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { messageOf } from '../../errors.ts';
import { pageOf, type RanCalls, type ToolCall } from '../calls.ts';
import { filesOfPick, filesOfText } from '../import-files.ts';
import { operate, type OperateWith } from './operate.ts';
import type { CallEntry, Calls, RunOptions, Starting } from './types.ts';

/** What runs a call, with where its entry shows. */
interface RunWith extends OperateWith {
  /** Opens the app's page at `path`. */
  navigate(path: string): void;
  ran: RanCalls;
  /** Changes the entry `key`. */
  update(key: number, change: Partial<Omit<CallEntry, 'key'>>): void;
}

/** Runs the calls, and takes the user's answers to their prompts. */
interface Runs extends Pick<Calls, 'answer' | 'pick'> {
  /** Runs the call of the entry `key`. Undefined when the user declined it, or `signal` stopped it. */
  run(key: number, call: ToolCall, options?: RunOptions): Promise<RunOperationResult | undefined>;
}

export function createRuns({ operations, kept, side, navigate, ran, update }: RunWith): Runs {
  const confirmations = new Map<number, (confirmed: boolean) => void>();
  const picks = new Map<number, (files: readonly File[] | undefined) => void>();

  const declined = (key: number, call: ToolCall): undefined => {
    if (call.id !== undefined) {
      ran.add(call.id);
    }
    update(key, { state: { step: 'declined' } });
    return undefined;
  };

  const confirmed = (key: number, call: ToolCall): Promise<boolean> => {
    update(key, { call, state: { step: 'confirm' } });
    return new Promise<boolean>((resolve) => confirmations.set(key, resolve));
  };

  // start_import's files: the model's text, once the user confirms its data files go in the
  // workspace, or else the user's pick, or why there are none. Undefined when the user declined it.
  const filesToStart = async (key: number, call: ToolCall): Promise<Starting | undefined> => {
    try {
      const given = filesOfText(call.arguments);
      if (given !== undefined) {
        return given.length < 2 || (await confirmed(key, call)) ? { files: given, text: true } : undefined;
      }
      update(key, { call, state: { step: 'pick' } });
      const picked = await new Promise<readonly File[] | undefined>((resolve) => picks.set(key, resolve));
      return picked === undefined ? undefined : { files: await filesOfPick(picked), text: false };
    } catch (error) {
      return { problem: messageOf(error) };
    }
  };

  // The relay stopped the call, as `signal`'s reason says: it doesn't count
  const stopped = (key: number, signal?: AbortSignal): undefined => {
    const why: unknown = signal?.reason;
    update(key, { state: { step: 'cancelled', ...((why === 'timeout' || why === 'disconnected') && { why }) } });
    return undefined;
  };

  // Confirms a write, or takes start_import's files, runs the call, and opens its page. Undefined
  // when the user declined it, or `signal` stopped it, which drops its prompt as the user's Don't does.
  const run = async (key: number, call: ToolCall, { confirm = false, signal }: RunOptions = {}): Promise<RunOperationResult | undefined> => {
    if (signal?.aborted) {
      return stopped(key, signal);
    }
    const stop = () => {
      confirmations.get(key)?.(false);
      confirmations.delete(key);
      picks.get(key)?.(undefined);
      picks.delete(key);
    };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      return await runOnce(key, call, confirm, signal);
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  };

  const runOnce = async (key: number, call: ToolCall, confirm: boolean, signal?: AbortSignal): Promise<RunOperationResult | undefined> => {
    const { name } = call.operation;
    let starting: Starting | undefined;
    if (confirm || confirmedInApp(call.operation)) {
      if (!(await confirmed(key, call))) {
        return signal?.aborted ? stopped(key, signal) : declined(key, call);
      }
    } else if (name === START_IMPORT) {
      starting = await filesToStart(key, call);
      if (starting === undefined) {
        return signal?.aborted ? stopped(key, signal) : declined(key, call);
      }
    }
    if (signal?.aborted) {
      return stopped(key, signal);
    }
    // Before it runs, so a frame torn down meanwhile doesn't run it again
    if (call.id !== undefined) {
      ran.add(call.id);
    }
    update(key, { call, state: { step: 'running' } });
    const result = await operate(call, starting, signal, { operations, kept, side });
    if (signal?.aborted) {
      return stopped(key, signal);
    }
    update(key, { state: { step: 'done', result } });
    const page = pageOf(call, result);
    if (page !== undefined) {
      navigate(page);
    }
    return result;
  };

  return {
    run,
    answer: (key, confirmed) => {
      confirmations.get(key)?.(confirmed);
      confirmations.delete(key);
    },
    pick: (key, files) => {
      picks.get(key)?.(files);
      picks.delete(key);
    },
  };
}
