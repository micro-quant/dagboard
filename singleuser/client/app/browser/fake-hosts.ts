// Fake HTTPS hosts for a browser's context, as the browser tests and the checks here fake them:
// a proxy on a port of its own tunnels only their requests, the pages' and their workers' alike, to
// a server whose certificate, made here with openssl, the context accepts, and the context's other
// requests, the app's own, don't go through it. Playwright's WebKit routes no worker's requests,
// so `context.route` can't fake what the monoserver's worker asks for there.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContextOptions } from 'playwright';

/** A fake host's answer to a request: its status, 200 by default, headers and body. */
export interface FakeAnswer {
  status?: number;
  headers: OutgoingHttpHeaders;
  body: string | Buffer;
}

/** How a fake host answers a request to `url`, whose body is `body`. */
export type FakeHostAnswer = (url: URL, request: IncomingMessage, body: Buffer) => FakeAnswer | Promise<FakeAnswer>;

/** Fake hosts, as serveFakeHosts serves them: the options of a context whose requests reach them, and what stops them. */
export interface ServedHosts {
  options: BrowserContextOptions;
  close: () => Promise<void>;
}

/** GitHub's answer to a repo it doesn't show, for a request no fake answers. */
export const NOT_FAKED: FakeAnswer = { status: 404, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"message":"Not Found"}' };

/** Serves `origins`, such as https://api.github.com, with `answer`, for a context made with the options it gives. */
export async function serveFakeHosts(origins: readonly string[], answer: FakeHostAnswer): Promise<ServedHosts> {
  const hosts = origins.map((origin) => new URL(origin).host);
  const keys = mkdtempSync(join(tmpdir(), 'fake-hosts-'));
  const made = spawnSync(
    'openssl',
    ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', `/CN=${hosts[0]}`, '-addext', `subjectAltName=${hosts.map((host) => `DNS:${host}`).join(',')}`, '-keyout', 'key.pem', '-out', 'cert.pem'],
    { cwd: keys, stdio: 'pipe' },
  );
  if (made.status !== 0) {
    rmSync(keys, { recursive: true, force: true });
    throw new Error(`openssl couldn't make the fake hosts' certificate: ${made.stderr}`);
  }
  const fake = createTlsServer({ key: readFileSync(join(keys, 'key.pem')), cert: readFileSync(join(keys, 'cert.pem')) }, async (request, response) => {
    const sent: Buffer[] = [];
    for await (const chunk of request) sent.push(chunk as Buffer);
    const { status = 200, headers, body } = await answer(new URL(request.url!, `https://${request.headers.host}`), request, Buffer.concat(sent));
    response.writeHead(status, headers).end(body);
  });
  rmSync(keys, { recursive: true, force: true });
  const proxy = createServer((_request, response) => response.writeHead(502).end());
  const tunnels = new Set<Socket>();
  proxy.on('connect', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    if (!hosts.some((host) => request.url === `${host}:443`)) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      return;
    }
    tunnels.add(socket);
    socket.on('close', () => tunnels.delete(socket));
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.unshift(head);
    fake.emit('connection', socket);
  });
  await new Promise<void>((listening) => proxy.listen(0, '127.0.0.1', listening));
  return {
    options: { proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, bypass: '127.0.0.1' }, ignoreHTTPSErrors: true },
    close: () => {
      tunnels.forEach((tunnel) => tunnel.destroy());
      proxy.closeAllConnections();
      return new Promise((closed) => proxy.close(() => closed()));
    },
  };
}
