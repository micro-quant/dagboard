// The server's settings, from its command line and its environment: the transport, stdio by
// default or HTTP on 127.0.0.1, the app's files and the hosts the frame may call, and the relay to
// the user's app tab: its port, its timeout and the file it keeps the paired token's hash
// in, and the prototype variants to turn on. None is a secret, and none is needed: the defaults
// are dagboard.ai's.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { OPT_IN_VARIANTS } from '@microquant/contracts/mcp-app';
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import type { EndpointOptions } from './endpoint.ts';

interface RelaySettings {
  /** The port on 127.0.0.1, 0 for any. */
  port: number;
  /** The file that keeps the paired token's SHA-256. */
  file: string;
  /** How long a call may take in the tab, in ms. */
  callTimeoutMs: number;
}

interface Settings extends Omit<EndpointOptions, 'relay'> {
  /** stdio, for a client that starts the server, or HTTP on 127.0.0.1 at `port`, path /mcp. */
  transport: 'stdio' | 'http';
  port: number;
  /** The relay to the user's app tab, or undefined when it's off. */
  relay?: RelaySettings;
  /** --help or --version, which print and exit. */
  print?: 'help' | 'version';
}

export const USAGE = `dagboard.ai's MCP server, which a local AI client starts over stdio.

Usage: dagboard-mcp [--http [--port <port>]] [--relay-port <port|off>]

  --http                    Serve MCP's Streamable HTTP at http://127.0.0.1:<port>/mcp, for a
                            client on this machine only, in place of stdio
  --port <port>             The port for --http (default 8080, 0 for any)
  --relay-port <port|off>   The port of the relay that your dagboard.ai tab connects to, at
                            ws://127.0.0.1:<port>/relay, or off for none. The default, ${DEFAULT_RELAY_PORT},
                            is the only one the tab connects to: another is for tests and tools
                            that connect to the relay themselves
  --help                    Print this
  --version                 Print the version

Environment:
  MCP_APP_BASE         The app's files, which the frame loads and whose tab may use the relay
                       (default https://dagboard.ai/)
  MCP_CONNECT_DOMAINS  Origins the frame may call beside the app's, comma-separated
  MCP_RELAY_PORT       The relay's port, or off, as --relay-port, which wins
  MCP_RELAY_TIMEOUT    How long a call may take in the tab, in seconds (default 300)
  MCP_RELAY_FILE       The file that keeps the paired tab's token hash
                       (default ~/.config/dagboard-mcp/relay.json)
  MCP_VARIANTS         Prototype tools to turn on, comma-separated: ${OPT_IN_VARIANTS.join(', ')}
                       (default none)
`;

const httpsOrigin = (text: string, name: string): string => {
  const url = new URL(text);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error(`${name} must be an https URL, and ${text} isn't`);
  }
  return url.origin;
};

/** The app's files as a folder: a base without its trailing slash would lose its last folder when its files resolve against it. */
function folderUrl(text: string): string {
  const url = new URL(text);
  if (!url.pathname.endsWith('/')) {
    url.pathname += '/';
  }
  return url.href;
}

/** The longest MCP_RELAY_TIMEOUT, in seconds: a timer's delay holds at most 2^31 - 1 ms, and Node fires a longer one at once. */
export const MAX_RELAY_TIMEOUT = Math.floor((2 ** 31 - 1) / 1000);

const isPort = (text: string): boolean => /^\d+$/.test(text) && Number(text) <= 65535;

/** The relay's settings in `port`, `env` and the user's `home`, or undefined when the port is off. */
function relayFrom(port: string, env: Record<string, string | undefined>, home: string): RelaySettings | undefined {
  if (port === 'off') {
    return undefined;
  }
  if (!isPort(port)) {
    throw new Error(`--relay-port and MCP_RELAY_PORT must be a port number or off, and ${port} isn't`);
  }
  const timeout = env.MCP_RELAY_TIMEOUT || '300';
  if (!/^\d+$/.test(timeout) || Number(timeout) === 0) {
    throw new Error(`MCP_RELAY_TIMEOUT must be a number of seconds, and ${timeout} isn't`);
  }
  if (Number(timeout) > MAX_RELAY_TIMEOUT) {
    throw new Error(`MCP_RELAY_TIMEOUT must be at most ${MAX_RELAY_TIMEOUT} seconds, about 24 days, and ${timeout} isn't`);
  }
  const file = env.MCP_RELAY_FILE || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'dagboard-mcp', 'relay.json');
  return { port: Number(port), file, callTimeoutMs: Number(timeout) * 1000 };
}

/**
 * The settings in `args` and `env`:
 * - --http, for Streamable HTTP on 127.0.0.1 in place of stdio, with --port, default 8080;
 * - --relay-port or MCP_RELAY_PORT, the relay's port, default 8787, the only one the app connects
 *   to, or off, with MCP_RELAY_TIMEOUT and MCP_RELAY_FILE;
 * - MCP_APP_BASE, the app's files, default https://dagboard.ai/, read as a folder;
 * - MCP_CONNECT_DOMAINS, the origins the frame may call beside the app's, comma-separated;
 * - MCP_VARIANTS, the prototype variants to turn on, comma-separated, of OPT_IN_VARIANTS; none by
 *   default, when the settings leave variants out.
 */
export function settingsFrom(args: string[], env: Record<string, string | undefined>, home: string = homedir()): Settings {
  const { values } = parseArgs({
    args,
    options: {
      http: { type: 'boolean' }, port: { type: 'string' }, 'relay-port': { type: 'string' }, help: { type: 'boolean' }, version: { type: 'boolean' },
    },
    strict: true,
  });
  const port = Number(values.port ?? 8080);
  if (values.port !== undefined && !values.http) {
    throw new Error('--port is for --http');
  }
  if (!isPort(values.port ?? '8080')) {
    throw new Error(`--port must be a port number, and ${values.port} isn't`);
  }
  const appBase = folderUrl(env.MCP_APP_BASE || 'https://dagboard.ai/');
  httpsOrigin(appBase, 'MCP_APP_BASE');
  const connectDomains = (env.MCP_CONNECT_DOMAINS ?? '')
    .split(',')
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .map((text) => httpsOrigin(text, 'MCP_CONNECT_DOMAINS'));
  const variants = [...new Set((env.MCP_VARIANTS ?? '').split(',').map((text) => text.trim()).filter((text) => text !== ''))];
  for (const variant of variants) {
    if (!OPT_IN_VARIANTS.includes(variant)) {
      throw new Error(`MCP_VARIANTS must name variants of ${OPT_IN_VARIANTS.join(', ')}, and ${variant} isn't one`);
    }
  }
  const relay = relayFrom(values['relay-port'] ?? (env.MCP_RELAY_PORT || String(DEFAULT_RELAY_PORT)), env, home);
  // Both on one port, one listener would fail, depending on which binds first; 0 is any free port, so two of them differ
  if (values.http && relay !== undefined && port !== 0 && relay.port === port) {
    throw new Error(`--port and the relay's port are both ${port}: give one another port, or --relay-port off`);
  }
  const print = values.help ? 'help' : values.version ? 'version' : undefined;
  return {
    transport: values.http ? 'http' : 'stdio', port, appBase, connectDomains, ...(variants.length > 0 && { variants }), ...(relay !== undefined && { relay }),
    ...(print !== undefined && { print }),
  };
}
