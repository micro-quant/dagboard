// Bytes as the checks of a package's provenance read and compare them: UTF-8, hex, base64 and
// PEM, SHA-256 with WebCrypto, and byte-by-byte equality. A value that isn't base64 is an
// invalid attestation.

import { invalid } from './errors.ts';

export const utf8 = (text: string) => new TextEncoder().encode(text);

/** A copy of the bytes as an ArrayBuffer of their own, as WebCrypto takes them. */
export const buffer = (bytes: Uint8Array) => bytes.slice().buffer;

export const sha256 = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', buffer(bytes)));

export function concat(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((at, part) => (bytes.set(part, at), at + part.length), 0);
  return bytes;
}

export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

export const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));

export function fromBase64(value: unknown, what: string): Uint8Array {
  if (typeof value !== 'string') {
    throw invalid(`${what}'s attestation is missing a value`);
  }
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    throw invalid(`${what}'s attestation has a value that isn't base64`);
  }
}

/** The DER certificate in a log entry's base64 of its PEM. */
export function fromPem(value: string, what: string): Uint8Array {
  const pem = new TextDecoder().decode(fromBase64(value, what));
  const match = /^-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*$/.exec(pem);
  return match === null ? new Uint8Array() : fromBase64(match[1]!.replace(/\s+/g, ''), what);
}
