// Loads the encoder vectors: vectors/encoder/*.json, each a list of vectors, and a
// bridge's known failures in vectors/encoder/known/<bridge>.json. README.md describes both.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorMessage, isObject } from '../guards.ts';
import type { Direction } from './checker.ts';
import { canonicalNative } from './description.ts';
import { canonicalDataType, canonicalValue } from './protojson.ts';

/** vectors/encoder, from this package's folder. */
export const DEFAULT_ENCODER_VECTORS = fileURLToPath(new URL('../../vectors/encoder', import.meta.url));

export interface EncoderVector {
  /** `<file>/<name>`, such as `timestamps/timestamp-nanos`. */
  id: string;
  /** What the vector pins, and why. */
  about: string;
  /** The type_system.DataType the brick declares, in canonical protojson. */
  dataType: Record<string, unknown>;
  /** The wire_types.Value, in canonical protojson. Absent when encoding `native` must fail. */
  wire?: Record<string, unknown>;
  /** The native value, in canonical form. */
  native: Record<string, unknown>;
  /** The directions that run: both, unless the vector has `only` or no `wire`. */
  directions: Direction[];
}

const KEYS = ['name', 'about', 'dataType', 'wire', 'native', 'only'];

function vector(file: string, raw: unknown, i: number): EncoderVector {
  const where = `${file}[${i}]`;
  if (!isObject(raw) || typeof raw.name !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(raw.name)) {
    throw new Error(`${where}: a vector needs a name in kebab-case`);
  }
  const id = `${basename(file, '.json')}/${raw.name}`;
  const unknown = Object.keys(raw).filter((key) => !KEYS.includes(key));
  if (unknown.length > 0) {
    throw new Error(`${id}: unexpected keys ${unknown.join(', ')}`);
  }
  if (typeof raw.about !== 'string' || raw.about === '') {
    throw new Error(`${id}: about must say what the vector pins`);
  }
  if (raw.only !== undefined && raw.only !== 'decode' && raw.only !== 'encode') {
    throw new Error(`${id}: only must be "decode" or "encode"`);
  }
  if (raw.wire === undefined && raw.only === 'decode') {
    throw new Error(`${id}: a vector without a wire value checks that encoding fails, so it can't be decode-only`);
  }
  const parse = <T>(what: string, f: (x: unknown) => T, x: unknown): T => {
    try {
      return f(x);
    } catch (err) {
      throw new Error(`${id}: ${what}: ${errorMessage(err)}`, { cause: err });
    }
  };
  const directions: Direction[] = raw.wire === undefined ? ['encode'] : raw.only ? [raw.only] : ['decode', 'encode'];
  return {
    id,
    about: raw.about,
    dataType: parse('dataType', canonicalDataType, raw.dataType),
    ...(raw.wire === undefined ? {} : { wire: parse('wire', canonicalValue, raw.wire) }),
    native: parse('native', canonicalNative, raw.native),
    directions,
  };
}

/** The vectors in `dir`'s JSON files, in file then list order. Throws on a malformed one. */
export function loadEncoderVectors(dir: string = DEFAULT_ENCODER_VECTORS): EncoderVector[] {
  const vectors = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().flatMap((file) => {
    const list = JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown;
    if (!Array.isArray(list)) {
      throw new Error(`${file}: expected a list of vectors`);
    }
    return list.map((raw, i) => vector(file, raw, i));
  });
  const seen = new Set<string>();
  for (const { id } of vectors) {
    if (seen.has(id)) {
      throw new Error(`${id}: two vectors have this name`);
    }
    seen.add(id);
  }
  return vectors;
}

/** `<vector id> <direction>`, which names one check. */
export const checkName = (id: string, direction: Direction): string => `${id} ${direction}`;

/** The known-failures file for a bridge, such as faasd-worker. */
export const knownFailuresFile = (bridge: string, dir: string = DEFAULT_ENCODER_VECTORS): string =>
  join(dir, 'known', `${bridge}.json`);

/**
 * A bridge's known failures, from `file`: each check's name, mapped to the issue that tracks it
 * (`#123`). None when the file doesn't exist. Throws for an entry that names no check, so the
 * list can't go stale when a vector is renamed.
 */
export function loadKnownFailures(file: string, vectors: EncoderVector[]): Map<string, string> {
  const known = new Map<string, string>();
  if (!existsSync(file)) {
    return known;
  }
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (!isObject(raw)) {
    throw new Error(`${file}: expected an object of vector ids`);
  }
  const byId = new Map(vectors.map((v) => [v.id, v]));
  for (const [id, entry] of Object.entries(raw)) {
    const v = byId.get(id);
    if (!v) {
      throw new Error(`${file}: no vector ${id}`);
    }
    if (!isObject(entry)) {
      throw new Error(`${file}: ${id}: expected {"decode": "#N", "encode": "#N"}`);
    }
    for (const [direction, issue] of Object.entries(entry)) {
      if (!v.directions.includes(direction as Direction)) {
        throw new Error(`${file}: ${id} has no ${direction} check`);
      }
      if (typeof issue !== 'string' || !/^#\d+$/.test(issue)) {
        throw new Error(`${file}: ${id} ${direction}: expected the issue that tracks it, such as "#123"`);
      }
      known.set(checkName(id, direction as Direction), issue);
    }
  }
  return known;
}
