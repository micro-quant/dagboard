// A fake app tab for the relays' tests, which speaks the relay's WebSocket as a browser's would,
// with the headers a test gives, and the servers the tests listen on.
import { randomBytes } from 'node:crypto';
import { request, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { readServerMessage, RELAY_PATH, RELAY_SUBPROTOCOL, type ServerMessage, type TabMessage } from '@microquant/contracts/mcp-relay';
import { expect } from 'vitest';
import { acceptKey, webSocket } from '../src/websocket.ts';

export const APP = 'https://app.example/';
export const APP_ORIGIN = 'https://app.example';

export interface FakeTab {
  send(message: TabMessage | Record<string, unknown>): void;
  /** The server's next message. */
  next(): Promise<ServerMessage>;
  /** The messages the server sent that no next() took yet. */
  readonly unread: ServerMessage[];
  /** The server's close code and reason, once the connection is over. */
  closed: Promise<{ code: number; reason: string }>;
  close(): void;
  /** Ends the TCP connection at once, as a tab that crashed. */
  destroy(): void;
}

export type Connected = { tab: FakeTab; status?: undefined } | { status: number; tab?: undefined };

/** A fake app tab that connects to the relay at `port`, as a browser's WebSocket would, with these headers. */
export function connect(port: number, { origin = APP_ORIGIN, host = `127.0.0.1:${port}`, protocol = RELAY_SUBPROTOCOL, path = RELAY_PATH } = {}): Promise<Connected> {
  const key = randomBytes(16).toString('base64');
  return new Promise((done, fail) => {
    const asked = request({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Host: host,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
        ...(protocol !== '' && { 'Sec-WebSocket-Protocol': protocol }),
        ...(origin !== '' && { Origin: origin }),
      },
    });
    asked.on('response', (res) => {
      res.resume();
      done({ status: res.statusCode! });
    });
    asked.on('upgrade', (res, socket, head) => {
      expect(res.headers['sec-websocket-accept']).toBe(acceptKey(key));
      expect(res.headers['sec-websocket-protocol']).toBe(RELAY_SUBPROTOCOL);
      const connection = webSocket(socket, head, { client: true, maxMessageBytes: 1 << 26 });
      const unread: ServerMessage[] = [];
      const waiting: ((message: ServerMessage) => void)[] = [];
      connection.onMessage = (text) => {
        const message = readServerMessage(text);
        expect(message, text).toBeDefined();
        const taker = waiting.shift();
        if (taker) {
          taker(message!);
        } else {
          unread.push(message!);
        }
      };
      const closed = new Promise<{ code: number; reason: string }>((closing) => {
        connection.onClose = (code, reason) => closing({ code, reason });
      });
      done({
        tab: {
          send: (message) => connection.send(JSON.stringify(message)),
          next: () => (unread.length > 0 ? Promise.resolve(unread.shift()!) : new Promise((taking) => waiting.push(taking))),
          unread,
          closed,
          close: () => connection.close(1000, 'bye'),
          destroy: () => socket.destroy(),
        },
      });
      sockets.push(socket);
    });
    asked.on('error', fail);
    asked.end();
  });
}

/** The servers the tests listen on, which closeAll closes. */
export const servers: Server[] = [];
const sockets: Duplex[] = [];

/** Ends every fake tab's connection, and closes every server. */
export async function closeAll(): Promise<void> {
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => {
    server.closeAllConnections();
    server.close(done);
  })));
}

/** Waits until `check` holds. */
export async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) {
    await new Promise((done) => setTimeout(done, 5));
  }
  expect(check()).toBe(true);
}

