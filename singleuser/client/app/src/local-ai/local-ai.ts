// Local AI apps on the app's page: the settings, the connection to the relay
// of dagboard.ai's MCP server, and the calls it passes, which run as the AI client's frame runs
// them (mcp-app/runner.ts): on the monoserver's operations, a write once the user confirms it in
// the tab, and then the app opens the page of what the call ran on. After a call that may write,
// the app reads what it shows again, so the change shows at once. started.ts starts it, on the
// app's page only: never in the AI client's frame, a widget's frame or the Pyodide hosts. It loads
// after the page's own scripts, so a first visit doesn't wait for it. The analytics count the
// first connection of a page (analytics.ts).
// AI apps on the internet, such as Claude on the web and on the phone, reach the same calls through
// dagboard.ai's hosted relay, where the build names one (RELAY_ORIGIN): a second connection, with
// settings of its own, whose calls run and show as the local ones do.
import type { OperationRunner } from '@microquant/backend-worker';
import { appOperationIn, readOnlyInApp } from '@microquant/contracts/mcp-app';
import { trackEvent } from '../analytics.ts';
import { createCalls, type Calls } from '../mcp-app/runner.ts';
import { hostedRelayUrl } from '@microquant/contracts/mcp-relay';
import { RELAY_ORIGIN } from './relay-origin.ts';
import { relayConnection, type RelayConnection, type RelayConnectionOptions } from './relay-connection.ts';
import { localAiStore, remoteAiStore, type LocalAiStore } from './settings.ts';
import { setLocalAi } from './started.ts';

export { localAi } from './started.ts';

/** AI apps on the internet: their settings, and the connection to the hosted relay. */
export interface RemoteAi {
  settings: LocalAiStore;
  connection: RelayConnection;
  /** The hosted relay's origin, which the MCP URL is on. */
  origin: string;
}

export interface LocalAi {
  settings: LocalAiStore;
  connection: RelayConnection;
  /** AI apps on the internet, where the build names a hosted relay. */
  remote?: RemoteAi;
  /** The calls the relay passed, which the tab's panel shows. */
  calls: Calls;
}

export interface LocalAiOptions {
  operations: OperationRunner;
  /** Opens the app's page at `path`, which the app does without bringing up the assistant's sidebar (openForAiApp). */
  navigate(path: string): void;
  /** Reads again what the app shows, after a call that may have changed the workspace. */
  changed(): void;
  /** Default: this browser's. */
  settings?: LocalAiStore;
  /** Default: a WebSocket. */
  open?: RelayConnectionOptions['open'];
  /** The settings of AI apps on the internet. Default: this browser's. */
  remoteSettings?: LocalAiStore;
  /** The hosted relay's origin, or null for none. Default: the build's. */
  relayOrigin?: string | null;
}

/** Starts following the settings, and connects while they're on. */
export function startLocalAi({
  operations, navigate, changed, settings = localAiStore(), open, remoteSettings = remoteAiStore(), relayOrigin = RELAY_ORIGIN,
}: LocalAiOptions): LocalAi {
  const calls = createCalls({ operations, navigate });
  const run: RelayConnectionOptions['run'] = async ({ name, arguments: args, confirm, variants }, signal) => {
    try {
      return await calls.relayed(name, args, { confirm, signal, ...(variants !== undefined && { variants }) });
    } finally {
      const operation = appOperationIn(name, variants);
      if (operation !== undefined && !readOnlyInApp(operation)) {
        changed();
      }
    }
  };
  const connection = relayConnection({ settings, ...(open !== undefined && { open }), run });
  onceConnected(connection, () => trackEvent('MCP connected'));
  const remote: RemoteAi | undefined = relayOrigin === null
    ? undefined
    : {
        settings: remoteSettings,
        origin: relayOrigin,
        connection: relayConnection({ settings: remoteSettings, hosted: { url: hostedRelayUrl(relayOrigin) }, ...(open !== undefined && { open }), run }),
      };
  if (remote !== undefined) {
    onceConnected(remote.connection, () => trackEvent('MCP relay connected'));
  }
  const started = { settings, connection, calls, ...(remote !== undefined && { remote }) };
  setLocalAi(started);
  return started;
}

/** Calls `connected` the first time `connection` connects, and never after, though it reconnects. */
export function onceConnected(connection: Pick<RelayConnection, 'state' | 'subscribe'>, connected: () => void): void {
  if (connection.state().state === 'connected') {
    connected();
    return;
  }
  const stop = connection.subscribe(() => {
    if (connection.state().state === 'connected') {
      stop();
      connected();
    }
  });
}
