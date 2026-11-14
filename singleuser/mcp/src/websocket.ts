// The little of WebSocket (RFC 6455) the relay needs, so the package keeps no dependencies: the
// server's handshake answer, and a connection over a socket that sends and reads text messages,
// answers pings, sends its own to find a dead peer, and closes with a code and a reason. Binary
// messages and extensions aren't spoken: a binary message closes the connection (1003), and no
// extension is accepted in the handshake. The tests' fake tab is a client of the same connection,
// which masks what it sends, as a client must.
import { createHash, randomBytes } from 'node:crypto';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** The Sec-WebSocket-Accept answer to a handshake's Sec-WebSocket-Key. */
export const acceptKey = (key: string): string => createHash('sha1').update(key + GUID).digest('base64');

const Opcode = { Continuation: 0x0, Text: 0x1, Binary: 0x2, Close: 0x8, Ping: 0x9, Pong: 0xa } as const;

/** The close codes of RFC 6455 that the connection itself uses. */
const CloseCode = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  PROTOCOL_ERROR: 1002,
  UNSUPPORTED: 1003,
  NO_STATUS: 1005,
  ABNORMAL: 1006,
  INVALID_DATA: 1007,
  TOO_BIG: 1009,
} as const;

/** XORs `bytes` with the four bytes of `key`, in place: a frame's masking, which the same again undoes. */
function applyMask(bytes: Buffer, key: Buffer): void {
  for (let i = 0; i < bytes.length; i++) {
    bytes[i]! ^= key[i & 3]!;
  }
}

/** One frame, masked when a client sends it. */
function encodeFrame(opcode: number, payload: Buffer, mask: boolean): Buffer {
  const length = payload.length;
  const lengthBytes = length < 126 ? 0 : length < 0x10000 ? 2 : 8;
  const head = Buffer.alloc(2 + lengthBytes + (mask ? 4 : 0));
  head[0] = 0x80 | opcode;
  head[1] = (mask ? 0x80 : 0) | (lengthBytes === 0 ? length : lengthBytes === 2 ? 126 : 127);
  if (lengthBytes === 2) {
    head.writeUInt16BE(length, 2);
  } else if (lengthBytes === 8) {
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  if (!mask) {
    return Buffer.concat([head, payload]);
  }
  const key = randomBytes(4);
  key.copy(head, 2 + lengthBytes);
  const masked = Buffer.from(payload);
  applyMask(masked, key);
  return Buffer.concat([head, masked]);
}

/** A close frame's payload: the code, then the reason in UTF-8, cut to fit a control frame's 125 bytes. */
function closePayload(code: number, reason: string): Buffer {
  const text = Buffer.from(reason, 'utf8').subarray(0, 123);
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(code, 0);
  text.copy(payload, 2);
  return payload;
}

/** A frame read from the start of the bytes received. */
interface Frame {
  fin: boolean;
  opcode: number;
  /** Unmasked, and a copy, so the bytes received can go. */
  payload: Buffer;
  /** How many of the bytes received it took, where the next frame starts. */
  size: number;
}

/** Why the connection closes, with the code it sends. */
interface Fault {
  code: number;
  reason: string;
}

/**
 * A frame's payload length, from its second byte, or the 2 or 8 bytes after it that a longer one
 * takes, and the offset where its mask or payload starts; or undefined until those have come, or
 * the fault for an 8-byte length over `maxMessageBytes`, which may be too large to be a number.
 */
function readLength(buffered: Buffer, maxMessageBytes: number): { length: number; offset: number } | Fault | undefined {
  const length = buffered[1]! & 0x7f;
  if (length === 126) {
    return buffered.length < 4 ? undefined : { length: buffered.readUInt16BE(2), offset: 4 };
  }
  if (length === 127) {
    if (buffered.length < 10) {
      return undefined;
    }
    const long = buffered.readBigUInt64BE(2);
    if (long > BigInt(maxMessageBytes)) {
      return { code: CloseCode.TOO_BIG, reason: 'A message is too large' };
    }
    return { length: Number(long), offset: 10 };
  }
  return { length, offset: 2 };
}

/**
 * The frame at the start of `buffered`, or undefined until all of it has come, or the fault that
 * closes the connection: an extension's bit, a mask where `client` reads none or none where a
 * server needs one, or a length over `maxMessageBytes`, which it refuses as soon as the length is read.
 */
function readFrame(buffered: Buffer, client: boolean, maxMessageBytes: number): Frame | Fault | undefined {
  if (buffered.length < 2) {
    return undefined;
  }
  const [b0, b1] = [buffered[0]!, buffered[1]!];
  if ((b0 & 0x70) !== 0) {
    return { code: CloseCode.PROTOCOL_ERROR, reason: 'No extension is spoken' };
  }
  const masked = (b1 & 0x80) !== 0;
  if (masked === client) {
    return { code: CloseCode.PROTOCOL_ERROR, reason: client ? 'A server frame is masked' : 'A client frame is not masked' };
  }
  const read = readLength(buffered, maxMessageBytes);
  if (read === undefined || 'reason' in read) {
    return read;
  }
  const { length, offset } = read;
  if (length > maxMessageBytes) {
    return { code: CloseCode.TOO_BIG, reason: 'A message is too large' };
  }
  const size = offset + (masked ? 4 : 0) + length;
  if (buffered.length < size) {
    return undefined;
  }
  const payload = Buffer.from(buffered.subarray(size - length, size));
  if (masked) {
    applyMask(payload, buffered.subarray(offset, offset + 4));
  }
  return { fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload, size };
}

/**
 * Whether a data frame comes out of order: a continuation with no message begun, or, while one
 * is, a frame that begins another; or an opcode that's neither text, binary nor a continuation.
 */
function outOfOrder(opcode: number, inMessage: boolean): boolean {
  if (opcode === Opcode.Continuation) {
    return !inMessage;
  }
  return inMessage || (opcode !== Opcode.Text && opcode !== Opcode.Binary);
}

interface WebSocketOptions {
  /** Whether this end is the client, which masks what it sends and reads frames unmasked. */
  client?: boolean;
  /** The most it reads of one message, in bytes; a larger one closes the connection (1009). */
  maxMessageBytes: number;
  /** How often it pings the peer, in ms, and closes the connection if no pong came since the last. 0: never. */
  pingIntervalMs?: number;
}

export interface WebSocketConnection {
  /** Sends one text message; nothing once the connection is closing. */
  send(text: string): void;
  /** Starts the closing handshake with `code` and `reason`, then ends the socket. */
  close(code: number, reason: string): void;
  /** Each text message. */
  onMessage: (text: string) => void;
  /** Once, when the connection is over, with the peer's code and reason, or 1006 for none. */
  onClose: (code: number, reason: string) => void;
  readonly closed: boolean;
}

/** A connection over `socket`, whose handshake is done, with `head`, the bytes already read after it. */
export function webSocket(socket: Duplex, head: Buffer, { client = false, maxMessageBytes, pingIntervalMs = 0 }: WebSocketOptions): WebSocketConnection {
  let buffered = head;
  let fragments: Buffer[] = [];
  let fragmentsBytes = 0;
  let firstOpcode: number = Opcode.Text;
  let closing = false;
  // The close frame this end sent, which ends the connection if the peer's never comes
  let sent: { code: number; reason: string } | undefined;
  let over = false;
  let ponged = true;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  const write = (opcode: number, payload: Buffer) => {
    if (!socket.destroyed) {
      socket.write(encodeFrame(opcode, payload, client));
    }
  };

  const finish = (code: number, reason: string) => {
    if (over) {
      return;
    }
    over = true;
    clearInterval(pinger);
    socket.destroy();
    connection.onClose(code, reason);
  };

  // The socket ended with no close frame from the peer: the one this end sent, if any, says why
  const ended = () => finish(sent?.code ?? CloseCode.ABNORMAL, sent?.reason ?? '');

  const close = (code: number, reason: string) => {
    if (closing || over) {
      return;
    }
    closing = true;
    sent = { code, reason };
    write(Opcode.Close, closePayload(code, reason));
    // The server ends the TCP connection once its close frame is out; a client waits for the peer's
    if (client) {
      setTimeout(() => finish(code, reason), 1000).unref();
    } else {
      socket.end();
    }
  };

  const message = (opcode: number, payload: Buffer) => {
    if (opcode === Opcode.Binary) {
      return close(CloseCode.UNSUPPORTED, 'Only text messages');
    }
    let text: string;
    try {
      text = decoder.decode(payload);
    } catch {
      return close(CloseCode.INVALID_DATA, 'A message is not UTF-8');
    }
    connection.onMessage(text);
  };

  // The peer's close frame, which this end echoes unless it sent its own, and which ends the connection
  const peerClosed = (payload: Buffer) => {
    const code = payload.length >= 2 ? payload.readUInt16BE(0) : CloseCode.NO_STATUS;
    const reason = payload.subarray(2).toString('utf8');
    if (!closing) {
      // Echo the peer's code, as the closing handshake asks
      closing = true;
      write(Opcode.Close, payload.subarray(0, 2));
    }
    socket.end();
    finish(code, reason);
  };

  // A control frame, whole and short: a ping, a pong or a close
  const control = (opcode: number, payload: Buffer) => {
    if (opcode === Opcode.Ping) {
      return write(Opcode.Pong, payload);
    }
    if (opcode === Opcode.Pong) {
      ponged = true;
      return;
    }
    if (opcode === Opcode.Close) {
      return peerClosed(payload);
    }
    return close(CloseCode.PROTOCOL_ERROR, 'An unknown control frame');
  };

  // A data frame, a whole message or a fragment of one, which the message's last frame completes
  const data = (fin: boolean, opcode: number, payload: Buffer) => {
    if (outOfOrder(opcode, fragments.length > 0)) {
      return close(CloseCode.PROTOCOL_ERROR, 'An unexpected frame');
    }
    fragments.push(payload);
    fragmentsBytes += payload.length;
    if (fragmentsBytes > maxMessageBytes) {
      return close(CloseCode.TOO_BIG, 'A message is too large');
    }
    if (fin) {
      const whole = fragments.length === 1 ? fragments[0]! : Buffer.concat(fragments);
      const first = opcode === Opcode.Continuation ? firstOpcode : opcode;
      fragments = [];
      fragmentsBytes = 0;
      message(first, whole);
    } else if (opcode !== Opcode.Continuation) {
      firstOpcode = opcode;
    }
  };

  const frame = ({ fin, opcode, payload }: Frame) => {
    if (opcode >= Opcode.Close) {
      if (!fin || payload.length > 125) {
        return close(CloseCode.PROTOCOL_ERROR, 'A control frame is fragmented or too long');
      }
      return control(opcode, payload);
    }
    if (closing) {
      // Data after this end's close frame
      return;
    }
    data(fin, opcode, payload);
  };

  // Reads every whole frame in what's buffered
  const read = () => {
    while (!over) {
      const next = readFrame(buffered, client, maxMessageBytes);
      if (next === undefined) {
        return;
      }
      if ('reason' in next) {
        return close(next.code, next.reason);
      }
      buffered = buffered.subarray(next.size);
      frame(next);
    }
  };

  socket.on('data', (chunk: Buffer) => {
    buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
    read();
  });
  // An HTTP server's sockets stay half open when the peer ends its side, so the end is the close
  socket.on('end', ended);
  socket.on('close', ended);
  socket.on('error', ended);

  const pinger = pingIntervalMs > 0
    ? setInterval(() => {
      if (!ponged) {
        return finish(CloseCode.ABNORMAL, 'No pong');
      }
      ponged = false;
      write(Opcode.Ping, Buffer.alloc(0));
    }, pingIntervalMs)
    : undefined;
  pinger?.unref();

  const connection: WebSocketConnection = {
    send: (text) => {
      if (!closing && !over) {
        write(Opcode.Text, Buffer.from(text, 'utf8'));
      }
    },
    close,
    onMessage: () => {},
    onClose: () => {},
    get closed() {
      return closing || over;
    },
  };
  // What came with the handshake
  queueMicrotask(read);
  return connection;
}
