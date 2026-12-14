// Creates the runner of the calls: the call the client shows the app for, the fallback where the
// frame can't run bricks, the app's own tools, and the calls the local server's relay passes the tab.
import { appArguments, appOperation, appOperationIn, optInVariants } from '@microquant/contracts/mcp-app';
import { createStore } from 'zustand';
import { appBaseUrl } from '../../app-origin.ts';
import { messageOf } from '../../errors.ts';
import type { AccountSide } from '../account.ts';
import type { CallToolResult, HostBridge } from '../bridge.ts';
import {
  APP_TOOLS, appLink, cantRunContext, cut, declinedContext, followUp, pageOf, ranCalls, ranContext, toolCallOf, type ToolCall,
} from '../calls.ts';
import { keptFiles } from '../import-files.ts';
import { inTab, trimmed } from './entries.ts';
import { createRuns } from './run.ts';
import type { CallEntry, Calls, CallsOptions, CallsState } from './types.ts';

export function createCalls({ operations, navigate, ran = ranCalls(), kept = keptFiles(), appBase = appBaseUrl(), account }: CallsOptions): Calls {
  const side: AccountSide | undefined = account === undefined ? undefined : { ...account, operations };
  const store = createStore<CallsState>(() => ({ entries: [] }));
  let nextKey = 1;
  let shownBridge: HostBridge | undefined;
  // Why the frame can't run bricks, once it's found it can't
  let cantRunReason: string | undefined;

  const add = (entry: Omit<CallEntry, 'key'>): number => {
    const key = nextKey++;
    store.setState(({ entries }) => ({ entries: trimmed([...entries, { key, ...entry }]) }));
    return key;
  };
  const update = (key: number, change: Partial<Omit<CallEntry, 'key'>>) =>
    store.setState(({ entries }) => ({ entries: entries.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)) }));
  const entry = (key: number) => store.getState().entries.find((it) => it.key === key);
  const { run, answer, pick } = createRuns({ operations, kept, side, navigate, ran, update });

  // The call the client shows the app for, in entry `key`, once the client has given its arguments
  // and the endpoint's answer; or undefined, with the entry saying why, for what isn't a call, and
  // for a call that ran in the user's own app tab
  const shownCall = async (key: number, bridge: HostBridge): Promise<ToolCall | undefined> => {
    let call: ToolCall;
    let answer: CallToolResult;
    try {
      const [args, result] = await Promise.all([bridge.toolArguments, bridge.toolResult]);
      answer = result;
      call = toolCallOf(args, result, bridge.context());
    } catch (error) {
      update(key, { state: { step: 'not-a-call', reason: messageOf(error) } });
      return undefined;
    }
    if (call.ranInTab) {
      // The model has its outcome, and the frame's workspace isn't the one it ran on
      update(key, { call, state: inTab(answer) });
      return undefined;
    }
    return call;
  };

  // Hands the model what came of the call in entry `key`: `context`, then the `line` that starts its
  // next turn, and marks whether the client took them
  const tell = async (key: number, bridge: HostBridge, context: string, line: string) => {
    try {
      await bridge.updateModelContext({ text: context });
      await bridge.sendMessage(line);
      update(key, { told: { ok: true } });
    } catch (error) {
      update(key, { told: { ok: false, reason: messageOf(error) } });
    }
  };

  // Runs the shown call, and hands the model what came of it
  const runAndTell = async (key: number, call: ToolCall, bridge: HostBridge) => {
    const result = await run(key, call);
    if (result === undefined) {
      await tell(key, bridge, declinedContext(call), followUp(call, 'declined'));
    } else {
      await tell(key, bridge, ranContext(call, result), followUp(call, result.isError ? 'failed' : 'ran'));
    }
  };

  return {
    store,
    tools: {
      list: () => APP_TOOLS,
      // The app's own tools come with no endpoint's answer, so no prototype variant is on for them
      call: async (name, args) => {
        const operation = appOperation(name);
        if (operation === undefined) {
          throw new Error(`dagboard.ai has no tool ${name}`);
        }
        const call: ToolCall = { operation, arguments: appArguments(name, args) };
        if (cantRunReason !== undefined) {
          return { content: [{ type: 'text', text: cantRunContext(call, cantRunReason, appLink(call, appBase)) }], isError: true };
        }
        const result = await run(add({ shown: false, call, state: { step: 'running' } }), call);
        return result === undefined
          ? { content: [{ type: 'text', text: declinedContext(call) }], isError: true }
          : { content: [{ type: 'text', text: cut(result.output) }], isError: result.isError };
      },
    },
    runShown: async (bridge) => {
      shownBridge = bridge;
      const key = add({ shown: true, state: { step: 'waiting' } });
      const call = await shownCall(key, bridge);
      if (call === undefined) {
        return;
      }
      if (call.id !== undefined && ran.has(call.id)) {
        update(key, { call, state: { step: 'ran-before' } });
        const page = pageOf(call);
        if (page !== undefined) {
          navigate(page);
        }
        return;
      }
      await runAndTell(key, call, bridge);
    },
    cantRun: async (bridge, reason) => {
      cantRunReason = reason;
      const key = add({ shown: true, state: { step: 'cant-run', reason, link: appLink(undefined, appBase) } });
      const call = await shownCall(key, bridge);
      if (call === undefined) {
        return;
      }
      const link = appLink(call, appBase);
      update(key, { call, state: { step: 'cant-run', reason, link } });
      await tell(key, bridge, cantRunContext(call, reason, link), followUp(call, 'cant-run', link));
    },
    answer,
    pick,
    again: async (key) => {
      const { call, shown } = entry(key) ?? {};
      if (call !== undefined && shown && shownBridge !== undefined && !call.ranInTab) {
        update(key, { told: undefined });
        await runAndTell(key, call, shownBridge);
      }
    },
    relayed: async (name, args, { confirm = false, signal, variants: asked } = {}) => {
      const variants = optInVariants(asked);
      const operation = appOperationIn(name, variants);
      if (operation === undefined) {
        return { text: `dagboard.ai has no tool ${name}.`, isError: true };
      }
      const call: ToolCall = { operation, arguments: appArguments(name, args, variants), ...(variants.length > 0 && { variants }) };
      const result = await run(add({ shown: false, call, state: { step: 'running' } }), call, { confirm, ...(signal !== undefined && { signal }) });
      return result === undefined ? { text: declinedContext(call), isError: true } : { text: cut(result.output), isError: result.isError };
    },
  };
}
