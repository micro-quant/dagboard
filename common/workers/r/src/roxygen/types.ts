// The DataTypes that a brick's tags declare, as R/types.R reads them.

import type { JsonObject } from '@bufbuild/protobuf';

import { deparse, parse, UnreadableBrick, type Expr } from './expr.ts';

/** The scalar types by the names a tag gives them, as types.R's SCALAR_TYPES. */
const SCALAR_TYPES: Record<string, string> = {
  numeric: 'FLOAT', double: 'FLOAT', float: 'FLOAT',
  integer: 'INT', int: 'INT',
  character: 'STRING', string: 'STRING', str: 'STRING',
  url: 'URL', markdown: 'MARKDOWN', html: 'HTML',
  logical: 'BOOL', bool: 'BOOL',
  POSIXct: 'TIMESTAMP', timestamp: 'TIMESTAMP',
  datetime: 'DATETIME', datetime64: 'DATETIME64', epoch: 'EPOCH', iso8601: 'ISO8601',
  Date: 'DATE', date: 'DATE',
  raw: 'BYTES', bytes: 'BYTES',
};

/** The containers by name, with the type system's message and container, as types.R's CONTAINERS. */
const CONTAINERS: Record<string, [string, string]> = {
  vector: ['series', 'LIST'], array: ['series', 'NDARRAY'], matrix: ['series', 'NDARRAY'],
  series: ['series', 'SERIES'], timeseries: ['series', 'TIMESERIES'],
  'data.frame': ['dataframe', ''],
  list: ['multimap', 'MAP'], map: ['multimap', 'MAP'], orderedmap: ['multimap', 'ORDEREDMAP'],
  multimap: ['multimap', 'MULTIMAP'], pairs: ['multimap', 'ORDEREDMULTIMAP'],
};

const TIMESERIES_INDEX = ['TIMESTAMP', 'STRING', 'STRING'];

const typeError = (text: string, why: string): never => {
  throw new UnreadableBrick(`the type ${text} ${why}`);
};

const scalarType = (e: Expr): string | undefined => (e.kind === 'name' ? SCALAR_TYPES[e.name] : undefined);

function scalarTypes(e: Expr, text: string): string[] {
  if (e.kind === 'call' && e.head === 'c') {
    return e.args.flatMap(({ value }) => scalarTypes(value, text));
  }
  return [scalarType(e) ?? typeError(text, `names ${deparse(e)}, which isn't a scalar type`)];
}

const oneScalar = (e: Expr, text: string): string => {
  const types = scalarTypes(e, text);
  return types.length === 1 ? types[0] : typeError(text, 'takes one type of values');
};

// A @param tag's type, whose error names the parameters it is for, as describe() does
export function paramType(who: string, text: string): JsonObject {
  try {
    return parseType(text);
  } catch (e) {
    if (e instanceof UnreadableBrick) throw new UnreadableBrick(`@param ${who}: ${e.message}`);
    throw e;
  }
}

/** The DataType, in protojson, that a tag's type text declares, as types.R's parse_type. */
export function parseType(text: string): JsonObject {
  let e: Expr;
  try {
    e = parse(text);
  } catch {
    return typeError(text, "doesn't parse");
  }
  const scalar = scalarType(e);
  if (scalar !== undefined) {
    return { scalar };
  }
  const name = e.kind === 'name' ? e.name : e.kind === 'call' ? e.head : '';
  const container = CONTAINERS[name] ?? typeError(text, "isn't a type");
  const args = e.kind === 'call' ? e.args : [];
  const values = args.filter(({ name }) => name === undefined).map(({ value }) => value);
  const named = Object.fromEntries(args.filter(({ name }) => name !== undefined).map(({ name, value }) => [name!, value]));
  const allowed = container[0] === 'series' ? (container[1] === 'SERIES' ? ['index'] : []) : container[0] === 'dataframe' ? ['index', 'columns'] : [];
  const unknown = Object.keys(named).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    typeError(text, `takes no ${unknown.join(', ')}`);
  }
  if (container[0] === 'dataframe') {
    const df: JsonObject = {};
    if (named.index) df.rowsIndex = scalarTypes(named.index, text);
    if (named.columns) df.colsIndex = scalarTypes(named.columns, text);
    if (values.length > 0) df.arrays = values.map((value) => oneScalar(value, text));
    return { dataframe: df };
  }
  if (values.length > 1) {
    typeError(text, 'takes one type of values');
  }
  const body: JsonObject = {};
  if (values.length === 1) body.values = oneScalar(values[0], text);
  if (container[0] === 'series') {
    if (named.index) body.index = scalarTypes(named.index, text);
    if (container[1] === 'TIMESERIES') body.index = [...TIMESERIES_INDEX];
  }
  body.container = container[1];
  return { [container[0]]: body };
}

/**
 * The type a tag's words start with, and the rest, or undefined when the first word isn't a type,
 * as types.R's split_type: a word, then any arguments in balanced parentheses.
 */
export function splitType(text: string): { text: string; rest: string } | undefined {
  text = text.trim();
  const word = /^[A-Za-z][A-Za-z0-9._]*/.exec(text)?.[0];
  if (word === undefined) {
    return undefined;
  }
  let end = word.length;
  if (text[end] === '(') {
    let depth = 0;
    let i = end;
    for (; i < text.length; i++) {
      depth += Number(text[i] === '(') - Number(text[i] === ')');
      if (depth === 0) break;
    }
    if (depth !== 0) {
      return undefined;
    }
    end = i + 1;
  }
  if (!(word in SCALAR_TYPES) && !(word in CONTAINERS)) {
    return undefined;
  }
  return { text: text.slice(0, end), rest: text.slice(end).trim() };
}

/** A @return's types: a list(name = type, ...) gives named outputs, as types.R's parse_return. */
export function parseReturn(text: string): [string, JsonObject][] {
  let e: Expr | undefined;
  try {
    e = parse(text);
  } catch {
    e = undefined;
  }
  if (e?.kind === 'call' && e.head === 'list' && e.args.length > 0 && e.args.every(({ name }) => name !== undefined && name !== '')) {
    return e.args.map(({ name, value }) => [name!, parseType(deparse(value))]);
  }
  return [['', parseType(text)]];
}
