// A tool call that runs in the user's app tab, through the relay, which the client may cancel.
import type { Operation } from '@microquant/contracts/ai';
import { ranInTabAnswer } from '@microquant/contracts/mcp-app';
import { Cancelled } from './protocol.ts';
import type { Request, ToolRelay } from './types.ts';

/**
 * The function that runs a call in the tab, whose answer has an id that `callId` makes, marked with
 * the opt-in variants the endpoint turned on, if any, as its other calls are.
 */
export function createRelayed(callId: () => string) {
  // A call that runs in the user's tab, which the client may cancel, by its request's id
  const relayed = async (relay: ToolRelay, operation: Operation<string>, args: Record<string, unknown>, request: Request, variants: readonly string[] = []) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal?.addEventListener('abort', abort, { once: true });
    const calls = (request.connection.calls ??= new Map());
    calls.set(request.id, controller);
    try {
      const { text, isError } = await (variants.length === 0 ? relay.call(operation, args, controller.signal) : relay.call(operation, args, controller.signal, variants));
      if (controller.signal.aborted) {
        throw new Cancelled();
      }
      return { content: [{ type: 'text', text }], structuredContent: ranInTabAnswer(operation.name, callId(), text), isError };
    } finally {
      request.signal?.removeEventListener('abort', abort);
      if (calls.get(request.id) === controller) {
        calls.delete(request.id);
      }
    }
  };
  return relayed;
}
