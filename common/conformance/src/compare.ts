// The comparison rules, the same for every target. Success responses are compared
// after the normalisation of mq-init's test.sh, its jsonnorm. Errors are compared by code
// and detail keys, not by message text. Nothing else is normalised: unpopulated fields such as
// "version": "" stay, and floats get no tolerance.

import { isObject } from './guards.ts';

// jq compares strings by their UTF-8 bytes
const compareStrings = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

const rank = (x: unknown): number =>
  x === null || x === undefined ? 0 : x === false ? 1 : x === true ? 2
    : typeof x === 'number' ? 3 : typeof x === 'string' ? 4 : Array.isArray(x) ? 5 : 6;

/** jq's order, which its sort_by uses: null, false, true, numbers, strings, arrays, objects. */
export function jqCompare(a: unknown, b: unknown): number {
  const r = rank(a) - rank(b);
  if (r !== 0) {
    return Math.sign(r);
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.sign(a - b);
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return Math.sign(compareStrings(a, b));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = jqCompare(a[i], b[i]);
      if (c !== 0) {
        return c;
      }
    }
    return Math.sign(a.length - b.length);
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a).sort(compareStrings);
    const c = jqCompare(keys, Object.keys(b).sort(compareStrings));
    if (c !== 0) {
      return c;
    }
    for (const key of keys) {
      const d = jqCompare(a[key], b[key]);
      if (d !== 0) {
        return d;
      }
    }
  }
  return 0;
}

// jq's sort_by is stable, and so is Array.prototype.sort
function sortListBy(o: Record<string, unknown>, list: string, key: string): void {
  const items = o[list];
  if (Array.isArray(items) && items.every((i) => isObject(i) && Object.hasOwn(i, key))) {
    o[list] = [...items].sort((a, b) => jqCompare(a[key], b[key]));
  }
}

/**
 * test.sh's jsonnorm: drops mtimeUtc and computationUuid at any depth, sorts `items` lists of
 * objects that all have a name by name, and `results` lists of objects that all have an id by
 * id, and sorts keys.
 */
export function normalize(x: unknown): unknown {
  if (Array.isArray(x)) {
    return x.map(normalize);
  }
  if (!isObject(x)) {
    return x;
  }
  // fromEntries, unlike assignment, keeps a "__proto__" key as data
  const out = Object.fromEntries(Object.keys(x)
    .filter((key) => key !== 'mtimeUtc' && key !== 'computationUuid')
    .sort(compareStrings)
    .map((key) => [key, normalize(x[key])]));
  sortListBy(out, 'items', 'name');
  sortListBy(out, 'results', 'id');
  return out;
}

/** JSON with sorted keys, which tells -0 from 0 as protojson does. */
export function canonical(x: unknown): string {
  if (Array.isArray(x)) {
    return `[${x.map(canonical).join(',')}]`;
  }
  if (isObject(x)) {
    const keys = Object.keys(x).sort(compareStrings);
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(x[key])}`).join(',')}}`;
  }
  if (Object.is(x, -0)) {
    return '-0';
  }
  return JSON.stringify(x) ?? 'undefined';
}

const MAX_DIFFERENCES = 20;
const MAX_SHOWN = 120;

const show = (x: unknown): string => {
  const s = canonical(x);
  return s.length <= MAX_SHOWN ? s : `${s.slice(0, MAX_SHOWN - 3)}...`;
};

const child = (path: string, key: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

function differences(expected: unknown, actual: unknown, path: string, out: string[]): void {
  if (out.length >= MAX_DIFFERENCES || canonical(expected) === canonical(actual)) {
    return;
  }
  if (isObject(expected) && isObject(actual)) {
    for (const key of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort(compareStrings)) {
      if (!Object.hasOwn(actual, key)) {
        out.push(`${child(path, key)}: missing, expected ${show(expected[key])}`);
      } else if (!Object.hasOwn(expected, key)) {
        out.push(`${child(path, key)}: not expected, got ${show(actual[key])}`);
      } else {
        differences(expected[key], actual[key], child(path, key), out);
      }
      if (out.length >= MAX_DIFFERENCES) {
        return;
      }
    }
  } else if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      out.push(`${path}: ${actual.length} items, expected ${expected.length}`);
    }
    for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
      differences(expected[i], actual[i], `${path}[${i}]`, out);
    }
  } else {
    out.push(`${path}: got ${show(actual)}, expected ${show(expected)}`);
  }
}

/**
 * Where a response differs from the expected one, after test.sh's normalisation: one line per
 * difference, at most 20. Empty when they match.
 */
export function responseDifferences(expected: unknown, actual: unknown): string[] {
  return valueDifferences(normalize(expected), normalize(actual));
}

/** Where a value differs from the expected one, as responseDifferences says, with no normalisation. */
export function valueDifferences(expected: unknown, actual: unknown): string[] {
  const out: string[] = [];
  differences(expected, actual, '$', out);
  return out;
}

// A detail is a google.protobuf.Any: its @type and the names of its fields, not their values
const detailKeys = (details: unknown): unknown =>
  Array.isArray(details)
    ? details.map((d) => (isObject(d) ? { '@type': d['@type'] ?? null, keys: Object.keys(d).sort(compareStrings) } : d))
    : details;

/**
 * Where an error differs from the expected one, comparing the code and each detail's @type and
 * field names, not the message text. A missing `details` counts as an empty list. Empty when
 * they match.
 */
export function errorDifferences(expected: unknown, actual: unknown): string[] {
  const view = (e: unknown) =>
    isObject(e) ? { code: e.code ?? null, details: detailKeys(e.details ?? []) } : e;
  const out: string[] = [];
  differences(view(expected), view(actual), '$', out);
  return out;
}
