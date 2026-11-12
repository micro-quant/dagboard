// The R bridge's checker bricks, as checker.ts's are the Python bridges'. An R brick
// declares its types in roxygen tags (common/workers/r/README.md), so each data type a vector
// declares needs the tag's type that declares it. The decode brick also tells describe() the
// declared kind, since R holds several kinds of value the same way (checker.R).

import { readFileSync } from 'node:fs';
import { canonical } from '../compare.ts';
import type { Checker, Direction } from './checker.ts';
import { canonicalDataType } from './protojson.ts';

/**
 * checker.R, then its parts, in the order it lists them. A brick's code is one text, so the parts
 * can't source() each other: the prelude joins them, with a blank line between.
 */
const R_CHECKER_FILES = ['checker.R', 'checker/describe.R', 'checker/describe-containers.R', 'checker/json.R', 'checker/build.R'];

/** describe() and build(), which both R checker bricks start with. */
export const R_CHECKER_PRELUDE = R_CHECKER_FILES.map((file) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')).join('\n');

// The R bridge's names for the scalar types (common/workers/r/R/types.R)
const SCALARS: Record<string, string> = {
  FLOAT: 'numeric', INT: 'integer', STRING: 'character', BOOL: 'logical', BYTES: 'raw',
  TIMESTAMP: 'POSIXct', DATETIME: 'datetime', DATE: 'Date', DATETIME64: 'datetime64', EPOCH: 'epoch', ISO8601: 'iso8601',
  URL: 'url', MARKDOWN: 'markdown', HTML: 'html',
};

const TIMESERIES_INDEX = ['TIMESTAMP', 'STRING', 'STRING'];

class NoTag extends Error {
  name = 'NoTag';
}

const cannot = (what: string): never => {
  throw new NoTag(`no R type declares ${what}`);
};

const scalar = (type: unknown): string =>
  (typeof type === 'string' && Object.hasOwn(SCALARS, type) ? SCALARS[type] : cannot(`the scalar type ${String(type ?? 'UNKNOWN')}`));

const scalars = (list: string[]): string => (list.length === 1 ? scalar(list[0]) : `c(${list.map(scalar).join(', ')})`);

/** A container's type, with its arguments: `series(numeric, index = character)`. */
const container = (name: string, args: string[]): string => (args.length === 0 ? name : `${name}(${args.join(', ')})`);

/** What a declared type is in R, and its tag's type. */
interface RType {
  /** The tag's type, such as `vector(numeric)`. */
  tag: string;
  /** The kind of value it gives, which checker.R's describe() takes. */
  kind: string;
  /** The scalar type it declares for its values, or "". */
  values: string;
}

/**
 * The type of an R tag that makes the R bridge declare `dataType`: `vector(numeric)` is a list of
 * floats, and `data.frame(numeric, index = character)` a dataframe. Throws for a type no tag
 * declares.
 */
export function rType(dataType: unknown): RType {
  const dt = canonicalDataType(dataType);
  if (typeof dt.scalar === 'string') {
    return { tag: scalar(dt.scalar), kind: 'scalar', values: dt.scalar };
  }
  if (dt.series) {
    return seriesType(dt.series);
  }
  if (dt.multimap) {
    return multimapType(dt.multimap);
  }
  if (dt.dataframe) {
    return dataframeType(dt.dataframe as Record<string, string[] | undefined>);
  }
  return cannot(canonical(dt));
}

function seriesType({ index = [], values, container: kind = 'SERIES' }: { index?: string[]; values?: string; container?: string }): RType {
  const args = values === undefined ? [] : [scalar(values)];
  switch (kind) {
    case 'LIST':
    case 'NDARRAY':
      return index.length > 0 ? cannot(`a ${kind} with index types`)
        : { tag: container(kind === 'LIST' ? 'vector' : 'array', args), kind: kind === 'LIST' ? 'list' : 'ndarray', values: values ?? '' };
    case 'SERIES':
      return { tag: container('series', [...args, ...(index.length > 0 ? [`index = ${scalars(index)}`] : [])]), kind: 'series', values: values ?? '' };
    case 'TIMESERIES':
      return canonical(index) !== canonical(TIMESERIES_INDEX) ? cannot(`a TIMESERIES indexed by ${canonical(index)}`)
        : { tag: container('timeseries', args), kind: 'series', values: values ?? '' };
    default:
      return cannot(`the container ${kind}`);
  }
}

function multimapType({ values, container: kind = 'MAP' }: { values?: string; container?: string }): RType {
  const names: Record<string, [string, string]> = {
    MAP: ['map', 'map'], ORDEREDMAP: ['orderedmap', 'orderedmap'], MULTIMAP: ['multimap', 'multimap'], ORDEREDMULTIMAP: ['pairs', 'pairs'],
  };
  const [name, describes] = Object.hasOwn(names, kind) ? names[kind] : cannot(`the container ${kind}`);
  return { tag: container(name, values === undefined ? [] : [scalar(values)]), kind: describes, values: values ?? '' };
}

function dataframeType({ rowsIndex = [], colsIndex = [], arrays = [] }: Record<string, string[] | undefined>): RType {
  const args = [
    ...arrays.map(scalar),
    ...(rowsIndex.length > 0 ? [`index = ${scalars(rowsIndex)}`] : []),
    ...(colsIndex.length > 0 ? [`columns = ${scalars(colsIndex)}`] : []),
  ];
  return { tag: container('data.frame', args), kind: 'dataframe', values: '' };
}

/** The R checker brick's source: the prelude, then a handle() whose tags declare `dataType`. */
export function rCheckerSource(direction: Direction, dataType: unknown): string {
  const { tag, kind, values } = rType(dataType);
  const handle = direction === 'decode'
    ? `#' @param x ${tag}\n#' @return character\nhandle <- function(x) describe(x, ${JSON.stringify(kind)}, ${JSON.stringify(values)})`
    : `#' @param d character\n#' @return ${tag}\nhandle <- function(d) build(d)`;
  return `${R_CHECKER_PRELUDE.replace(/\n+$/, '')}\n\n${handle}\n`;
}

/** The R bridge's checker bricks. */
export const R_CHECKER: Checker = { source: rCheckerSource };
