// Runs the server on the user's machine: `npx @micro-quant/mcp`, which a local AI client
// starts over stdio, `npm start --workspace @micro-quant/mcp` from the source, or the bundle in
// Claude Desktop's extension. With --http it serves Streamable HTTP on 127.0.0.1 only, and stops on
// SIGTERM or SIGINT once the requests in flight have their answers, and stops at once, saying so,
// when it can't listen. Beside either, unless it's off,
// it listens for the user's app tab on ws://127.0.0.1:8787/relay (relay.ts), and prints the
// code that pairs a tab. If another program, such as another client's copy of this server, has the
// port, it serves with no relay. The app connects on 8787 only, so a relay on another port says
// that no tab of the app will reach it. Settings: settings.ts.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import { createEndpoint, SERVER_INFO } from './endpoint.ts';
import { httpHandler } from './http.ts';
import { createRelay, fileTokenStore, type Relay } from './relay.ts';
import { settingsFrom, USAGE } from './settings.ts';
import { serveStdio } from './stdio.ts';

let settings;
try {
  settings = settingsFrom(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`${(error as Error).message}\n\n${USAGE}`);
  process.exit(2);
}
const { transport, port, relay: relaySettings, print, ...options } = settings;
if (print !== undefined) {
  console.log(print === 'help' ? USAGE : SERVER_INFO.version);
  process.exit(0);
}

let relay: Relay | undefined;
let relayServer: Server | undefined;
if (relaySettings !== undefined) {
  const { appBase = 'https://dagboard.ai/' } = options;
  const listening = createRelay({ appBase, store: fileTokenStore(relaySettings.file), callTimeoutMs: relaySettings.callTimeoutMs });
  relay = listening;
  relayServer = createServer(listening.handleRequest);
  relayServer.on('upgrade', listening.handleUpgrade);
  relayServer.on('error', (error: NodeJS.ErrnoException) => {
    relay = undefined;
    console.error(
      error.code === 'EADDRINUSE'
        ? `dagboard.ai's relay can't listen on port ${relaySettings.port}, which another program uses, such as this server for another client: tools answer as with no tab`
        : `dagboard.ai's relay can't listen: ${error.message}. Tools answer as with no tab`,
    );
  });
  relayServer.listen(relaySettings.port, '127.0.0.1', () => {
    const { port: listening } = relayServer!.address() as AddressInfo;
    console.error(
      `dagboard.ai's relay at ws://127.0.0.1:${listening}/relay, for your dagboard.ai tab at ${new URL(appBase).origin}. ` +
      `To pair the tab, enter the code ${relay!.pairingCode} in it`,
    );
    if (listening !== DEFAULT_RELAY_PORT) {
      // Another port is for tests and tools that connect to the relay themselves: the app's page policy names no other
      console.error(`dagboard.ai's app connects to the relay on port ${DEFAULT_RELAY_PORT} only, so its tab won't reach this one on port ${listening}`);
    }
  });
}

// Only while the relay listens: one that couldn't leaves the calls to the frame
const endpoint = createEndpoint({
  ...options,
  ...(relaySettings !== undefined && {
    relay: { connected: () => relay?.connected() ?? false, call: (...args) => relay!.call(...args) },
  }),
});

const stopRelay = (done: () => void) => {
  relay?.close();
  if (relayServer?.listening) {
    // A tab that doesn't end its connection holds it at most a second
    const late = setTimeout(done, 1000);
    relayServer.close(() => {
      clearTimeout(late);
      done();
    });
    relayServer.closeAllConnections();
  } else {
    done();
  }
};

if (transport === 'stdio') {
  console.error(`dagboard.ai's MCP server on stdio, with the app at ${options.appBase}`);
  await serveStdio(endpoint, process.stdin, process.stdout);
  // The client closed the input: the relay alone would keep the process running
  stopRelay(() => process.exit(0));
} else {
  const server = createServer(httpHandler(endpoint, { path: '/mcp' }));
  // A port another program has, such as another dev server on 8080, stops the server with what to do
  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `dagboard.ai's MCP server can't listen on port ${port}, which another program uses: pick another with --port, or --port 0 for any`
        : `dagboard.ai's MCP server can't listen on port ${port}: ${error.message}`,
    );
    stopRelay(() => process.exit(1));
  });
  server.listen(port, '127.0.0.1', () => {
    const { port: listening } = server.address() as AddressInfo;
    console.error(`dagboard.ai's MCP server at http://127.0.0.1:${listening}/mcp, for this machine only, with the app at ${options.appBase}`);
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => stopRelay(() => server.close(() => process.exit(0))));
  }
}
