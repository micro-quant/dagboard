// The JSON of npm's attestations and of what they sign, read strictly: a field that isn't there,
// or a value of another type, is an invalid attestation, never a default.

import { invalid } from './errors.ts';

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function field(object: unknown, key: string, what: string): unknown {
  if (!isObject(object) || !(key in object)) {
    throw invalid(`${what}'s attestation has no ${key}`);
  }
  return object[key];
}

export function text(value: unknown, what: string): string {
  if (typeof value !== 'string') throw invalid(`${what}'s attestation has a value that isn't text`);
  return value;
}

/** A whole number, 0 or more, as a JSON number or as a string of digits, as Sigstore's JSON gives 64-bit ones. */
export function integer(value: unknown, what: string): number {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) throw invalid(`${what}'s attestation has a value that isn't a whole number`);
  return number;
}

export function json(bytes: Uint8Array, what: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid(`${what}'s attestation has a part that isn't JSON`);
  }
}
