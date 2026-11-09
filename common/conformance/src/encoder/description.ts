// The language-neutral description of the native value a brick sees, which the encoder vectors
// write in `native` and the checker bricks write back (README.md defines it). canonicalNative
// gives two descriptions of the same value the same form: ints as decimal strings, -0 as "-0",
// and times with their fraction's trailing zeros dropped and a zero offset written as Z. It
// throws on anything that isn't a description, so a typo in a vector fails loudly.

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

/** The element types, which a scalar's `kind` or a container's `dtype` names. */
const DTYPES = ['float', 'int', 'string', 'bool', 'timestamp', 'datetime', 'date', 'bytes', 'object'] as const;
type Dtype = (typeof DTYPES)[number];

const SCALARS = new Set<string>([...DTYPES.filter((d) => d !== 'object'), 'none']);

class DescriptionError extends Error {
  name = 'DescriptionError';
}

const fail = (path: string, why: string): never => {
  throw new DescriptionError(`${path}: ${why}`);
};

function keys(x: Record<string, unknown>, allowed: string[], path: string): void {
  for (const key of Object.keys(x)) {
    if (!allowed.includes(key)) {
      fail(path, `unexpected key ${key}`);
    }
  }
}

const TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)?$/;

function time(x: unknown, path: string): string {
  const m = typeof x === 'string' ? TIME.exec(x) : null;
  if (!m) {
    return fail(path, `${JSON.stringify(x)} isn't an RFC 3339 time`);
  }
  const fraction = (m[2] ?? '').replace(/0+$/, '');
  const zone = m[3] === '+00:00' || m[3] === '-00:00' ? 'Z' : m[3] ?? '';
  return `${m[1]}${fraction ? `.${fraction}` : ''}${zone}`;
}

function element(x: unknown, dtype: Dtype, path: string): unknown {
  if (x === null) {
    return null;
  }
  switch (dtype) {
    case 'float':
      if (typeof x === 'string' && ['NaN', 'Infinity', '-Infinity', '-0'].includes(x)) {
        return x;
      }
      return typeof x === 'number' ? (Object.is(x, -0) ? '-0' : x) : fail(path, `${JSON.stringify(x)} isn't a float`);
    case 'int':
      return (typeof x === 'string' && /^-?\d+$/.test(x)) || (typeof x === 'number' && Number.isSafeInteger(x))
        ? BigInt(x).toString() : fail(path, `${JSON.stringify(x)} isn't an int`);
    case 'string':
      return typeof x === 'string' ? x : fail(path, `${JSON.stringify(x)} isn't a string`);
    case 'bool':
      return typeof x === 'boolean' ? x : fail(path, `${JSON.stringify(x)} isn't a bool`);
    case 'timestamp':
    case 'datetime':
      return time(x, path);
    case 'date':
      return typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) ? x : fail(path, `${JSON.stringify(x)} isn't a date`);
    case 'bytes':
      if (!isObject(x) || typeof x.typeRef !== 'string' || typeof x.value !== 'string') {
        return fail(path, 'expected {typeRef, value}');
      }
      keys(x, ['typeRef', 'value'], path);
      return { typeRef: x.typeRef, value: Buffer.from(x.value, 'base64').toString('base64') };
    case 'object':
      return canonicalScalar(x, path);
  }
}

function dtype(x: unknown, path: string): Dtype {
  return (DTYPES as readonly unknown[]).includes(x) ? (x as Dtype) : fail(path, `${JSON.stringify(x)} isn't a dtype`);
}

function list(x: unknown, path: string): unknown[] {
  return Array.isArray(x) ? x : fail(path, 'expected a list');
}

function elements(x: Record<string, unknown>, path: string): { dtype: Dtype; values: unknown[] } {
  const d = dtype(x.dtype, `${path}.dtype`);
  return { dtype: d, values: list(x.values, `${path}.values`).map((v, i) => element(v, d, `${path}.values[${i}]`)) };
}

function canonicalScalar(x: unknown, path: string): Record<string, unknown> {
  if (!isObject(x) || typeof x.kind !== 'string' || !SCALARS.has(x.kind)) {
    return fail(path, `expected a scalar's description, not ${JSON.stringify(x)}`);
  }
  if (x.kind === 'none') {
    keys(x, ['kind'], path);
    return { kind: 'none' };
  }
  if (x.kind === 'bytes') {
    keys(x, ['kind', 'typeRef', 'value'], path);
    return { kind: 'bytes', ...(element({ typeRef: x.typeRef, value: x.value }, 'bytes', path) as object) };
  }
  keys(x, ['kind', 'value'], path);
  if (x.value === null) {
    fail(`${path}.value`, 'a missing scalar is {"kind": "none"}');
  }
  return { kind: x.kind, value: element(x.value, x.kind as Dtype, `${path}.value`) };
}

function levels(x: unknown, path: string): unknown[] {
  return list(x, path).map((level, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(level)) {
      return fail(at, 'expected an index level');
    }
    if (level.name !== undefined && typeof level.name !== 'string') {
      fail(`${at}.name`, 'expected a string');
    }
    const name = level.name === undefined ? {} : { name: level.name };
    if (Object.hasOwn(level, 'range')) {
      keys(level, ['name', 'range'], at);
      return Number.isInteger(level.range) && (level.range as number) >= 0
        ? { ...name, range: level.range } : fail(`${at}.range`, 'expected a size');
    }
    keys(level, ['name', 'dtype', 'values'], at);
    return { ...name, ...elements(level, at) };
  });
}

function items(x: Record<string, unknown>, nested: boolean, path: string): { dtype: Dtype; items: unknown[] } {
  const d = dtype(x.dtype, `${path}.dtype`);
  return {
    dtype: d,
    items: list(x.items, `${path}.items`).map((item, i) => {
      const at = `${path}.items[${i}]`;
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string') {
        return fail(at, 'expected [key, value]');
      }
      const value = nested
        ? list(item[1], `${at}[1]`).map((v, j) => element(v, d, `${at}[1][${j}]`))
        : element(item[1], d, `${at}[1]`);
      return [item[0], value];
    }),
  };
}

/** The canonical form of a description. Throws if it isn't one. */
export function canonicalNative(x: unknown, path = '$'): Record<string, unknown> {
  if (!isObject(x)) {
    return fail(path, 'expected a description');
  }
  switch (x.kind) {
    case 'list':
      keys(x, ['kind', 'dtype', 'values'], path);
      return { kind: x.kind, ...elements(x, path) };
    case 'ndarray':
      keys(x, ['kind', 'shape', 'dtype', 'values'], path);
      return {
        kind: x.kind,
        shape: list(x.shape, `${path}.shape`).map((n, i) => (Number.isInteger(n) ? n : fail(`${path}.shape[${i}]`, 'expected a size'))),
        ...elements(x, path),
      };
    case 'series':
      keys(x, ['kind', 'index', 'dtype', 'values'], path);
      return { kind: x.kind, index: levels(x.index, `${path}.index`), ...elements(x, path) };
    case 'dataframe':
      keys(x, ['kind', 'index', 'columns', 'arrays'], path);
      return {
        kind: x.kind,
        index: levels(x.index, `${path}.index`),
        columns: levels(x.columns, `${path}.columns`),
        arrays: list(x.arrays, `${path}.arrays`).map((a, i) => {
          const at = `${path}.arrays[${i}]`;
          if (!isObject(a)) {
            return fail(at, 'expected {dtype, values}');
          }
          keys(a, ['dtype', 'values'], at);
          return elements(a, at);
        }),
      };
    case 'map':
    case 'orderedmap':
    case 'pairs':
    case 'multimap':
      keys(x, ['kind', 'dtype', 'items'], path);
      return { kind: x.kind, ...items(x, x.kind === 'multimap', path) };
    default:
      return canonicalScalar(x, path);
  }
}
