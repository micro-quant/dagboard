// Local AI apps on the app's page: the settings, the connection to the relay
// of dagboard.ai's MCP server, and the calls it passes, which run as the AI client's frame runs
// them (mcp-app/runner.ts): on the monoserver's operations, a write once the user confirms it in
// the tab, and then the app opens the page of what the call ran on. After a call that may write,
// the app reads what it shows again, so the change shows at once. started.ts starts it, on the
// app's page only: never in the AI client's frame, a widget's frame or the Pyodide hosts. It loads
// after the page's own scripts, so a first visit doesn't wait for it.
import type { OperationRunner } from '@microquant/backend-worker';
import { appOperation, readOnlyInApp } from '@microquant/contracts/mcp-app';
import { createCalls, type Calls } from '../mcp-app/runner.ts';
import { relayConnection, type RelayConnection, type RelayConnectionOptions } from './relay-connection.ts';
import { localAiStore, type LocalAiStore } from './settings.ts';
import { setLocalAi } from './started.ts';

export { localAi } from './started.ts';

export interface LocalAi {
  settings: LocalAiStore;
  connection: RelayConnection;
  /** The calls the relay passed, which the tab's panel shows. */
  calls: Calls;
}

export interface LocalAiOptions {
  operations: OperationRunner;
  /** Opens the app's page at `path`. */
  navigate(path: string): void;
  /** Reads again what the app shows, after a call that may have changed the workspace. */
  changed(): void;
  /** Default: this browser's. */
  settings?: LocalAiStore;
  /** Default: a WebSocket. */
  open?: RelayConnectionOptions['open'];
}

/** Starts following the settings, and connects while they're on. */
export function startLocalAi({ operations, navigate, changed, settings = localAiStore(), open }: LocalAiOptions): LocalAi {
  const calls = createCalls({ operations, navigate });
  const connection = relayConnection({
    settings,
    ...(open !== undefined && { open }),
    run: async ({ name, arguments: args, confirm }, signal) => {
      try {
        return await calls.relayed(name, args, { confirm, signal });
      } finally {
        const operation = appOperation(name);
        if (operation !== undefined && !readOnlyInApp(operation)) {
          changed();
        }
      }
    },
  });
  const started = { settings, connection, calls };
  setLocalAi(started);
  return started;
}
